defmodule BnestApp.CodexChat do
  @moduledoc """
  The Codex chat bounded context: each user's conversation with the local Codex agent, its
  saved transcript, and the models the agent offers.

  This module is the context's application-service facade. Its adapters come from
  application configuration under `config :bnest_app, BnestApp.CodexChat`, one per port in
  `BnestApp.CodexChat.Ports`, so a test can supply doubles. Functions that reach a port take
  an optional `store:` transcript-store handle or `agent_session:` module; without one they
  use the configured adapter. The transcript and model rules are the exported, pure
  `BnestApp.CodexChat.Domain`, which callers use to render and edit a transcript.

  A conversation is opened for the calling process, which receives the session's
  `{:codex, session, event}` messages (see `BnestApp.CodexChat.Ports.AgentSession`) and
  passes each event to `apply_event/2`.
  """

  use Boundary,
    top_level?: true,
    type: :strict,
    deps: [Logger, BnestApp.Clock, BnestApp.Entropy],
    exports: [{Domain, []}, {Ports, []}]

  alias BnestApp.CodexChat.Domain.Attachment
  alias BnestApp.CodexChat.Domain.Conversations
  alias BnestApp.CodexChat.Domain.GeneratedImage
  alias BnestApp.CodexChat.Domain.ModelAccess
  alias BnestApp.CodexChat.Domain.RepositoryAccess
  alias BnestApp.CodexChat.Domain.RepositoryImage
  alias BnestApp.CodexChat.Domain.Transcript

  alias BnestApp.CodexChat.Domain.TranscriptRecord
  alias BnestApp.CodexChat.ModelCatalog
  alias BnestApp.CodexChat.Ports.TranscriptStore

  @unavailable "Codex is not available."
  @fresh_conversation "The previous Codex conversation was unavailable. Your transcript is preserved in a fresh conversation."
  @interrupted "The previous response was interrupted. Your transcript is preserved; send a new message to continue."
  @stale "Newer chat data exists. Reload before continuing."
  @unsaved "Chat could not be saved. Your previous saved chat is unchanged."

  @type option ::
          {:store, TranscriptStore.handle()}
          | {:agent_session, module()}
          | {:now, DateTime.t()}
          | {:attachment_store, module()}
          | {:images, [Path.t()]}
          | {:existing, non_neg_integer()}
          | {:keep, [String.t()]}
          | {:min_age_seconds, non_neg_integer()}
  @type session :: term()

  @doc """
  The configured adapter for a Codex chat port: `:agent_session`, `:model_discovery` or
  `:transcript_store`.
  """
  @spec adapter(atom()) :: module()
  def adapter(port) do
    :bnest_app
    |> Application.fetch_env!(__MODULE__)
    |> Keyword.fetch!(port)
  end

  @doc """
  The repository image a Codex reply may show, as `{:ok, content_type, bytes}`, or `:error` for
  every refusal (ADR 002, Decision 2). `path` is the repository-relative path as decoded from the
  request. The path is checked before the port is asked for anything; the port's bytes are
  checked for size and signature before they are returned. A path under the pre-rename folder
  `apps/bnest-app/` is also tried under `apps/bnest-web/`, so a reply saved before the rename keeps
  its image. The renamed path is tried only when the port answers `{:error, :not_found}` for the
  requested path (missing file, symbolic link, over the size limit, or read error). If the port
  returns bytes for the requested path and they then fail the signature or size check, the request
  is refused without trying the renamed path. A `repository_images:` option replaces the configured
  `:repository_images` adapter.
  """
  @spec repository_image(String.t(), [{:repository_images, module()}]) ::
          {:ok, String.t(), binary()} | :error
  def repository_image(path, options \\ []) do
    repository_images =
      Keyword.get_lazy(options, :repository_images, fn -> adapter(:repository_images) end)

    max_bytes = RepositoryImage.max_bytes()

    with {:ok, references} <- RepositoryImage.references(path),
         {:ok, bytes} <- read_first_reference(references, repository_images, max_bytes),
         {:ok, content_type} <- RepositoryImage.signature(bytes) do
      {:ok, content_type, bytes}
    else
      _refused -> :error
    end
  end

  # Only {:error, :not_found} from the port moves on to the next reference, which then meets every
  # rule itself. Bytes the port returns are never retried under another reference: an over-limit
  # result, or a later signature failure, is refused.
  defp read_first_reference([reference | rest], repository_images, max_bytes) do
    case repository_images.read(reference, max_bytes) do
      {:ok, bytes} when byte_size(bytes) <= max_bytes ->
        {:ok, bytes}

      {:error, :not_found} when rest != [] ->
        read_first_reference(rest, repository_images, max_bytes)

      _refused ->
        :error
    end
  end

  @doc """
  The generated image a Codex reply may show, as `{:ok, content_type, bytes}`, or `:error`
  for every refusal (ADR 007, Decision 2). `thread` and `file` are the last two segments of
  the saved path, as decoded from the request. The names are checked before the port is asked
  for anything; the port's bytes are checked for size and signature before they are returned.
  A `generated_images:` option replaces the configured `:generated_images` adapter.
  """
  @spec generated_image(String.t(), String.t(), [{:generated_images, module()}]) ::
          {:ok, String.t(), binary()} | :error
  def generated_image(thread, file, options \\ []) do
    generated_images =
      Keyword.get_lazy(options, :generated_images, fn -> adapter(:generated_images) end)

    max_bytes = GeneratedImage.max_bytes()

    with {:ok, reference} <- GeneratedImage.reference(thread, file),
         {:ok, bytes} when byte_size(bytes) <= max_bytes <-
           generated_images.read(reference, max_bytes),
         {:ok, content_type} <- RepositoryImage.signature(bytes) do
      {:ok, content_type, bytes}
    else
      _refused -> :error
    end
  end

  @doc """
  Stores the photos a visitor attached to one message, as `{:ok, attachments}` in upload order.
  Each attachment is `%{id, content_type, bytes}`. `existing:` counts the photos the message
  already carries. Nothing is kept unless every upload is accepted: photos already written are
  removed when a later write fails.
  """
  @spec store_attachments(String.t(), [binary()], [option()]) ::
          {:ok, [Attachment.attachment()]} | {:error, Attachment.refusal()}
  def store_attachments(owner_id, uploads, options \\ []) do
    store = attachment_store(options)

    with {:ok, photos} <- Attachment.validate(uploads, Keyword.get(options, :existing, 0)) do
      put_photos(store, owner_id, photos, [])
    end
  end

  @doc "The bytes of a staged upload file at `path`, or the read error."
  @spec read_upload(Path.t()) :: {:ok, binary()} | {:error, atom()}
  def read_upload(path), do: adapter(:attachment_store).read_upload(path)

  defp put_photos(_store, _owner_id, [], stored), do: {:ok, Enum.reverse(stored)}

  defp put_photos(store, owner_id, [photo | rest], stored) do
    case store.put(owner_id, photo.extension, photo.bytes) do
      {:ok, id} ->
        attachment = %{id: id, content_type: photo.content_type, bytes: byte_size(photo.bytes)}
        put_photos(store, owner_id, rest, [attachment | stored])

      {:error, reason} ->
        Enum.each(stored, &store.delete(owner_id, &1.id))
        {:error, reason}
    end
  end

  @doc """
  The photo `id` of `owner_id` as `{:ok, content_type, bytes}`, or `:error` for every refusal.
  The bytes are sniffed again before they are returned.
  """
  @spec attachment(String.t(), String.t(), [option()]) :: {:ok, String.t(), binary()} | :error
  def attachment(owner_id, id, options \\ []) do
    with true <- Attachment.valid_id?(id),
         {:ok, bytes} <- attachment_store(options).read(owner_id, id, Attachment.max_bytes()),
         {:ok, photo} <- Attachment.photo(bytes) do
      {:ok, photo.content_type, bytes}
    else
      _refused -> :error
    end
  end

  @doc "The absolute path of photo `id` of `owner_id`, for the Codex agent to read, or `:error`."
  @spec attachment_path(String.t(), String.t(), [option()]) :: {:ok, Path.t()} | :error
  def attachment_path(owner_id, id, options \\ []) do
    with true <- Attachment.valid_id?(id),
         {:ok, path} <- attachment_store(options).path(owner_id, id) do
      {:ok, path}
    else
      _refused -> :error
    end
  end

  @doc "Whether photo `id` of `owner_id` is still kept."
  @spec attachment_available?(String.t(), String.t(), [option()]) :: boolean()
  def attachment_available?(owner_id, id, options \\ []),
    do: match?({:ok, _path}, attachment_path(owner_id, id, options))

  @doc "Removes the photos `attachments` name, when the visitor discards them."
  @spec discard_attachments(String.t(), [Attachment.attachment()], [option()]) ::
          :ok | {:error, :write_failed}
  def discard_attachments(owner_id, attachments, options \\ []),
    do: delete_attachments(owner_id, Enum.map(attachments, & &1.id), options)

  @doc """
  Removes the photos `ids` name at once, whatever their age. Each photo of a deleted conversation is
  removed this way, once the change is saved.
  """
  @spec delete_attachments(String.t(), [String.t()], [option()]) :: :ok | {:error, :write_failed}
  def delete_attachments(owner_id, ids, options \\ []) do
    store = attachment_store(options)

    if Enum.all?(ids, &(store.delete(owner_id, &1) == :ok)),
      do: :ok,
      else: {:error, :write_failed}
  end

  @doc """
  Removes every photo of `owner_id` that no conversation in `conversations` references, that is not in
  the `keep:` option (the photos still in the composer), and that is at least the grace period old. The
  grace period is the `orphan_grace_seconds` of `config :bnest_app, BnestApp.CodexChat`, or the
  `min_age_seconds:` option. Call it after a conversation is deleted or the chat is cleared, once the
  change is saved.
  """
  @spec prune_attachments(String.t(), Conversations.t(), [option()]) ::
          {:ok, non_neg_integer()} | {:error, :write_failed}
  def prune_attachments(owner_id, conversations, options \\ []) do
    kept = Conversations.attachment_ids(conversations) ++ Keyword.get(options, :keep, [])
    min_age = Keyword.get_lazy(options, :min_age_seconds, &orphan_grace_seconds/0)
    attachment_store(options).prune(owner_id, kept, min_age)
  end

  defp orphan_grace_seconds, do: adapter(:orphan_grace_seconds)

  defp attachment_store(options),
    do: Keyword.get_lazy(options, :attachment_store, fn -> adapter(:attachment_store) end)

  @doc "The context's processes, for the application supervisor to start."
  @spec child_specs() :: [Supervisor.child_spec() | module()]
  def child_specs, do: [ModelCatalog]

  @doc "Every model the local Codex agent offers."
  @spec models() :: [ModelCatalog.model()]
  def models, do: ModelCatalog.all()

  @doc "Which of the offered models `user` may use, and which of them and which efforts they may pick."
  @spec model_access(map()) :: ModelAccess.access()
  def model_access(user), do: ModelAccess.resolve(user, models())

  @doc """
  The transcript `owner_id` saved last, with its stored record. The store's error is
  returned as is (`{:error, :missing}` when they saved none), and `{:error, :unrestorable}`
  when the stored state is no transcript.
  """
  @spec load_transcript(String.t(), [option()]) ::
          {:ok, Transcript.t(), map()} | {:error, atom()}
  def load_transcript(owner_id, options \\ []) do
    with {:ok, record} <-
           options
           |> store()
           |> TranscriptStore.read(owner_id) do
      case Transcript.restore(record["state"]) do
        {:ok, transcript} -> {:ok, transcript, record}
        :error -> {:error, :unrestorable}
      end
    end
  end

  @doc """
  Saves `transcript` as the `chat` record of `owner_id` over `previous`, the record it last
  loaded or saved (`nil` for none), and returns the stored record.

  The write expects the revision of `previous`, so a chat that changed in between is kept.
  A failed write returns the transcript failed with the message to show; a transcript that
  has no valid snapshot is not saved and returns `:error`. The record is stamped with the
  `now:` option, the current time by default, truncated to the second.
  """
  @spec save_transcript(String.t(), Transcript.t(), map() | nil, [option()]) ::
          {:ok, map()} | {:error, Transcript.t()} | :error
  def save_transcript(owner_id, transcript, previous, options \\ []) do
    with {:ok, snapshot} <- Transcript.snapshot(transcript) do
      now = Keyword.get_lazy(options, :now, &BnestApp.Clock.utc_now/0)

      case options
           |> store()
           |> TranscriptStore.write(
             owner_id,
             TranscriptRecord.expected_revision(previous),
             TranscriptRecord.record(owner_id, snapshot, previous, now)
           ) do
        {:ok, record} -> {:ok, record}
        {:error, :stale} -> {:error, Transcript.fail(transcript, @stale)}
        {:error, _reason} -> {:error, Transcript.fail(transcript, @unsaved)}
      end
    end
  end

  @doc """
  The conversations `owner_id` saved last, with the stored record. The store's error
  is returned as is (`{:error, :missing}` when they saved none), and
  `{:error, :unrestorable}` when the stored state is neither a conversations set nor
  a single transcript written before conversations existed (which loads as one
  conversation).
  """
  @spec load_conversations(String.t(), [option()]) ::
          {:ok, Conversations.t(), map()} | {:error, atom()}
  def load_conversations(owner_id, options \\ []) do
    now = Keyword.get_lazy(options, :now, &BnestApp.Clock.utc_now/0)

    with {:ok, record} <-
           options
           |> store()
           |> TranscriptStore.read(owner_id) do
      case Conversations.restore(record["state"], now, id: BnestApp.Entropy.hex_id()) do
        {:ok, conversations} -> {:ok, conversations, record}
        :error -> {:error, :unrestorable}
      end
    end
  end

  @doc """
  Saves `conversations` as the `chat` record of `owner_id` over `previous`, the
  record it last loaded or saved (`nil` for none), and returns the stored record.

  The write expects the revision of `previous`, so a chat that changed in between
  is kept. A failed write returns the conversations with their selected transcript
  failed with the message to show; conversations that have no valid snapshot are
  not saved and return `:error`. The record is stamped with the `now:` option, the
  current time by default, truncated to the second.
  """
  @spec save_conversations(String.t(), Conversations.t(), map() | nil, [option()]) ::
          {:ok, map()} | {:error, Conversations.t()} | :error
  def save_conversations(owner_id, conversations, previous, options \\ []) do
    with {:ok, snapshot} <- Conversations.snapshot(conversations) do
      now = Keyword.get_lazy(options, :now, &BnestApp.Clock.utc_now/0)

      case options
           |> store()
           |> TranscriptStore.write(
             owner_id,
             TranscriptRecord.expected_revision(previous),
             TranscriptRecord.record(owner_id, snapshot, previous, now)
           ) do
        {:ok, record} -> {:ok, record}
        {:error, :stale} -> {:error, fail_selected(conversations, @stale, now)}
        {:error, _reason} -> {:error, fail_selected(conversations, @unsaved, now)}
      end
    end
  end

  @doc "Every conversation of `conversations`, newest first."
  @spec list_conversations(Conversations.t()) :: [Conversations.listed()]
  def list_conversations(conversations), do: Conversations.list(conversations)

  @doc "The selected conversation of `conversations`, with its transcript."
  @spec selected_conversation(Conversations.t()) ::
          {:ok, Conversations.selected()} | {:error, :missing_conversation}
  def selected_conversation(conversations), do: Conversations.selected(conversations)

  @doc "Opens a new empty conversation in `conversations` and selects it."
  @spec create_conversation(Conversations.t(), keyword()) ::
          {:ok, String.t(), Conversations.t()} | {:error, :too_many}
  def create_conversation(conversations, options \\ []),
    do: Conversations.create(conversations, with_now(with_id(options)))

  @doc "Selects the conversation `id` in `conversations`."
  @spec select_conversation(Conversations.t(), String.t()) ::
          {:ok, Conversations.t()} | {:error, :unknown_conversation}
  def select_conversation(conversations, id), do: Conversations.select(conversations, id)

  @doc """
  Deletes the conversation `id` from `conversations`. Deleting the selected
  conversation falls back to the most recently updated one.
  """
  @spec delete_conversation(Conversations.t(), String.t(), keyword()) ::
          {:ok, Conversations.t()} | {:error, :unknown_conversation}
  def delete_conversation(conversations, id, options \\ []),
    do: Conversations.delete(conversations, id, with_now(with_id(options)))

  @doc "Restores a browser snapshot of conversations stamped with `now`, drawing an id for a legacy transcript."
  @spec restore_conversations(map(), DateTime.t()) :: {:ok, Conversations.t()} | :error
  def restore_conversations(snapshot, now),
    do: Conversations.restore(snapshot, now, id: BnestApp.Entropy.hex_id())

  @doc "A fresh conversation set with one selected conversation, with a new id unless `id:` is given."
  @spec new_conversations(keyword()) :: Conversations.t()
  def new_conversations(options) do
    options
    |> with_id()
    |> Conversations.new()
  end

  @doc "Renames the conversation `id` in `conversations`."
  @spec rename_conversation(Conversations.t(), String.t(), String.t(), keyword()) ::
          {:ok, Conversations.t()} | {:error, :unknown_conversation | :invalid_title}
  def rename_conversation(conversations, id, title, options \\ []),
    do: Conversations.rename(conversations, id, title, with_now(options))

  @doc "Stores `transcript` in the conversation `id` and stamps its update time."
  @spec put_conversation_transcript(Conversations.t(), String.t(), Transcript.t(), keyword()) ::
          {:ok, Conversations.t()} | {:error, :unknown_conversation}
  def put_conversation_transcript(conversations, id, transcript, options \\ []),
    do: Conversations.put_transcript(conversations, id, transcript, with_now(options))

  @doc "The title a conversation takes from its first visitor message and the photos it carries."
  @spec default_conversation_title(String.t() | nil, non_neg_integer()) :: String.t()
  def default_conversation_title(prompt, photo_count \\ 0),
    do: Conversations.title_for(prompt, photo_count)

  @doc """
  Opens a Codex conversation for the calling process with the transcript's model and
  reasoning effort, resuming its thread.

  Returns `{:ok, session, transcript}` when it opened; `{:fresh, session, transcript}` when
  the saved thread could not be resumed and a fresh conversation keeps the transcript, which
  the caller should save; and `{:error, transcript}` with the transcript failed when Codex is
  unavailable.
  """
  @spec open_conversation(Transcript.t(), RepositoryAccess.mode(), [option()]) ::
          {:ok | :fresh, session(), Transcript.t()} | {:error, Transcript.t()}
  def open_conversation(transcript, repository_mode, options \\ []) do
    agent_session = agent_session(options)

    case open(agent_session, transcript, transcript.thread_id, repository_mode) do
      {:ok, session} ->
        {:ok, session, transcript}

      {:error, _reason} when transcript.thread_id != nil ->
        fresh = %{transcript | thread_id: nil, error: @fresh_conversation}

        case open(agent_session, fresh, nil, repository_mode) do
          {:ok, session} -> {:fresh, session, fresh}
          {:error, _reason} -> {:error, Transcript.fail(fresh, @unavailable)}
        end

      {:error, _reason} ->
        {:error, Transcript.fail(transcript, @unavailable)}
    end
  end

  @doc """
  Replaces `session`, whose thread could not be resumed, with a fresh conversation that keeps
  the transcript. Returns the new session and the transcript to save, or the transcript failed
  when Codex is unavailable.
  """
  @spec replace_conversation(session(), Transcript.t(), RepositoryAccess.mode(), [option()]) ::
          {:ok, session(), Transcript.t()} | {:error, Transcript.t()}
  def replace_conversation(session, transcript, repository_mode, options \\ []) do
    agent_session = agent_session(options)
    agent_session.close(session)
    fresh = %{Transcript.fail(transcript, @fresh_conversation) | thread_id: nil}

    case open(agent_session, fresh, nil, repository_mode) do
      {:ok, replacement} -> {:ok, replacement, fresh}
      {:error, _reason} -> {:error, Transcript.fail(fresh, @unavailable)}
    end
  end

  @doc """
  The turn a reopened conversation still owes: `{:resend, prompt, transcript}` to send once
  more, `:none`, or `{:interrupted, transcript}` failed when it was already resent.
  """
  @spec recover_pending_turn(Transcript.t()) ::
          {:resend, String.t(), Transcript.t()} | :none | {:interrupted, Transcript.t()}
  def recover_pending_turn(transcript) do
    case Transcript.continuation_prompt(transcript) do
      {:ok, prompt, resent} -> {:resend, prompt, resent}
      {:error, :none} -> :none
      {:error, :already_attempted} -> {:interrupted, Transcript.fail(transcript, @interrupted)}
    end
  end

  @doc """
  Sends `prompt` and the absolute paths of its `images:` option to the conversation. Returns
  `transcript` unchanged when Codex took it, or failed when Codex is unavailable.
  """
  @spec send_prompt(session(), Transcript.t(), String.t(), [option()]) ::
          {:ok, Transcript.t()} | {:error, Transcript.t()}
  def send_prompt(session, transcript, prompt, options \\ []) do
    images = Keyword.get(options, :images, [])

    case agent_session(options).send_prompt(session, prompt, images) do
      :ok -> {:ok, transcript}
      {:error, _reason} -> {:error, Transcript.fail(transcript, @unavailable)}
    end
  end

  @doc "Closes the conversation."
  @spec close(session(), [option()]) :: :ok
  def close(session, options \\ []), do: agent_session(options).close(session)

  @doc """
  Applies a session event to the transcript. A new thread, a completed turn and an error
  return `{:persist, transcript}`, to save now; streamed answer and progress updates return
  `{:checkpoint, transcript}`, to save soon; any other event is `:ignore`d.
  """
  @spec apply_event(Transcript.t(), term()) ::
          {:persist | :checkpoint, Transcript.t()} | :ignore
  def apply_event(transcript, {:thread_started, thread_id}),
    do: {:persist, Transcript.put_thread_id(transcript, thread_id)}

  def apply_event(transcript, {:assistant_update, item_id, text}),
    do: {:checkpoint, Transcript.update_assistant(transcript, item_id, text)}

  def apply_event(transcript, {:assistant_update, text}),
    do: {:checkpoint, Transcript.update_assistant(transcript, text)}

  def apply_event(transcript, {:reasoning_update, item_id, text}),
    do: {:checkpoint, Transcript.update_progress(transcript, item_id, :reasoning, text)}

  def apply_event(transcript, {:activity_update, item_id, text}),
    do: {:checkpoint, Transcript.update_progress(transcript, item_id, :activity, text)}

  def apply_event(transcript, {:image_generated, file}) when is_binary(file),
    do: {:checkpoint, Transcript.append_generated_image(transcript, file)}

  def apply_event(transcript, :turn_completed), do: {:persist, Transcript.complete(transcript)}

  def apply_event(transcript, {:error, message}),
    do: {:persist, Transcript.fail(transcript, message)}

  def apply_event(_transcript, _event), do: :ignore

  defp open(agent_session, transcript, thread_id, repository_mode) do
    agent_session.open(
      self(),
      thread_id,
      transcript.model,
      transcript.reasoning_effort,
      repository_mode
    )
  end

  # Callers only pass conversations whose snapshot just succeeded, so a selected
  # conversation is always present.
  defp fail_selected(conversations, message, now) do
    {:ok, %{id: id, transcript: transcript}} = Conversations.selected(conversations)

    {:ok, failed} =
      Conversations.put_transcript(conversations, id, Transcript.fail(transcript, message),
        now: now
      )

    failed
  end

  defp with_now(options), do: Keyword.put_new_lazy(options, :now, &BnestApp.Clock.utc_now/0)

  defp with_id(options), do: Keyword.put_new_lazy(options, :id, &BnestApp.Entropy.hex_id/0)

  defp agent_session(options),
    do: Keyword.get_lazy(options, :agent_session, fn -> adapter(:agent_session) end)

  defp store(options),
    do: Keyword.get_lazy(options, :store, fn -> adapter(:transcript_store).new() end)
end
