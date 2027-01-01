defmodule BnestApp.CodexChat.Domain.Transcript do
  @moduledoc false

  alias BnestApp.CodexChat.Domain.Attachment
  alias BnestApp.CodexChat.Domain.ModelAccess
  alias BnestApp.CodexChat.Domain.Settings

  # Version 5 carries each photo's metadata. A chat with no photo is written as version 4, the shape the previous
  # revision reads, so a rollback still shows it (ADR 009, Consequences).
  @snapshot_version 5
  @photo_free_snapshot_version 4
  @max_attachments Attachment.max_count()
  @max_messages 200
  @max_content_bytes 100_000
  @max_thread_id_bytes 512
  @max_model_bytes 128
  @max_runner_item_id_bytes 512
  @max_progress_items 20
  @max_progress_content_bytes 20_000
  @reasoning_efforts ~w(none minimal low medium high xhigh max ultra)

  @type progress_kind :: :reasoning | :activity | :status

  @type progress_item :: %{
          item_id: String.t(),
          kind: progress_kind(),
          content: String.t()
        }

  @type message :: %{
          id: pos_integer(),
          role: :visitor | :assistant,
          content: String.t(),
          streaming: boolean(),
          update_count: non_neg_integer(),
          active_item_id: String.t() | nil,
          progress: [progress_item()],
          attachments: [Attachment.attachment()]
        }

  @type t :: %{
          messages: [message()],
          next_id: pos_integer(),
          busy: boolean(),
          pending_turn: map() | nil,
          error: String.t() | nil,
          thread_id: String.t() | nil,
          model: String.t(),
          reasoning_effort: String.t()
        }

  @spec new(String.t(), String.t()) :: t()
  def new(
        model \\ Settings.preferred_model(),
        reasoning_effort \\ Settings.preferred_reasoning_effort()
      ) do
    %{
      messages: [],
      next_id: 1,
      busy: false,
      pending_turn: nil,
      error: nil,
      thread_id: nil,
      model: model,
      reasoning_effort: reasoning_effort
    }
  end

  @spec select_model(t(), String.t(), String.t()) :: {:ok, t()} | {:error, t()}
  def select_model(%{busy: true} = chat, _model, _reasoning_effort), do: {:error, chat}

  def select_model(chat, model, reasoning_effort) do
    if valid_model?(model) and reasoning_effort in @reasoning_efforts do
      {:ok, %{chat | model: model, reasoning_effort: reasoning_effort, error: nil}}
    else
      {:error, chat}
    end
  end

  @spec enforce_model(t(), String.t(), String.t()) :: t()
  def enforce_model(chat, model, reasoning_effort)
      when is_binary(model) and byte_size(model) > 0 and is_binary(reasoning_effort) and
             reasoning_effort in @reasoning_efforts do
    %{chat | model: model, reasoning_effort: reasoning_effort}
  end

  @spec put_thread_id(t(), String.t()) :: t()
  def put_thread_id(chat, thread_id) when is_binary(thread_id) do
    if valid_thread_id?(thread_id), do: %{chat | thread_id: thread_id}, else: chat
  end

  @spec snapshot(t()) :: {:ok, map()} | :error
  def snapshot(%{
        busy: busy,
        pending_turn: pending_turn,
        messages: messages,
        thread_id: thread_id,
        model: model,
        reasoning_effort: reasoning_effort
      }) do
    if is_boolean(busy) and valid_pending_turn?(pending_turn, messages, busy) and
         valid_snapshot_thread?(thread_id, messages) and valid_model?(model) and
         reasoning_effort in @reasoning_efforts do
      version = snapshot_version(messages, pending_turn)

      {:ok,
       %{
         "version" => version,
         "thread_id" => thread_id,
         "model" => model,
         "reasoning_effort" => reasoning_effort,
         "messages" => Enum.map(messages, &snapshot_message(&1, version)),
         "pending_turn" => snapshot_pending_turn(pending_turn, version)
       }}
    else
      :error
    end
  end

  def snapshot(_chat), do: :error

  @spec restore(term()) :: {:ok, t()} | :error
  def restore(%{
        "version" => @snapshot_version,
        "thread_id" => thread_id,
        "model" => model,
        "reasoning_effort" => reasoning_effort,
        "messages" => messages,
        "pending_turn" => pending_turn
      })
      when is_list(messages) and length(messages) <= @max_messages do
    with true <- valid_snapshot_thread?(thread_id, messages),
         true <- valid_model?(model),
         true <- reasoning_effort in @reasoning_efforts,
         {:ok, restored_messages} <- restore_messages(messages),
         {:ok, restored_pending_turn} <- restore_pending_turn(pending_turn, restored_messages) do
      restored_messages = mark_pending_streaming(restored_messages, restored_pending_turn)

      {:ok,
       restored_state(
         restored_messages,
         restored_pending_turn,
         thread_id,
         model,
         reasoning_effort
       )}
    else
      _invalid -> :error
    end
  end

  def restore(%{"version" => version, "messages" => messages} = snapshot)
      when version in [1, 2, 3, 4] do
    restore(
      snapshot
      |> Map.put("version", @snapshot_version)
      |> Map.put("model", upgraded_model(Map.get(snapshot, "model")))
      |> Map.put_new("reasoning_effort", Settings.preferred_reasoning_effort())
      |> Map.put_new("pending_turn", nil)
      |> Map.update("pending_turn", nil, &upgrade_pending_turn/1)
      |> Map.put("messages", Enum.map(messages, &upgrade_message/1))
    )
  end

  def restore(_snapshot), do: :error

  defp restored_state(messages, pending_turn, thread_id, model, reasoning_effort) do
    %{
      messages: messages,
      next_id: next_id(messages),
      busy: not is_nil(pending_turn),
      pending_turn: pending_turn,
      error: nil,
      thread_id: thread_id,
      model: model,
      reasoning_effort: reasoning_effort
    }
  end

  @doc """
  Adds the visitor's message and the assistant's pending reply. The message is trimmed, and it
  may be empty only when it carries at least one photo. `attachments` are the photos the message
  already stored (see `BnestApp.CodexChat.Domain.Attachment`).
  """
  @spec submit(t(), String.t(), [Attachment.attachment()]) :: {:ok, t()} | {:error, t()}
  def submit(chat, prompt, attachments \\ [])

  def submit(%{busy: true} = chat, _prompt, _attachments), do: {:error, chat}

  def submit(chat, prompt, attachments) do
    content = String.trim(prompt)

    if sendable?(content, attachments) do
      visitor = %{message(chat.next_id, :visitor, content, false) | attachments: attachments}
      assistant = message(chat.next_id + 1, :assistant, "", true)

      {:ok,
       %{
         chat
         | messages: chat.messages ++ [visitor, assistant],
           next_id: chat.next_id + 2,
           busy: true,
           pending_turn: %{
             prompt: content,
             assistant_message_id: assistant.id,
             continuation_attempted: false,
             attachments: attachments
           },
           error: nil
       }}
    else
      {:error, chat}
    end
  end

  defp sendable?(content, attachments) do
    (content != "" or attachments != []) and length(attachments) <= @max_attachments and
      Enum.all?(attachments, &Attachment.valid_attachment?/1)
  end

  @doc "The ids of every photo the transcript references: in its messages and in its pending turn."
  @spec attachment_ids(t()) :: [String.t()]
  def attachment_ids(chat) do
    message_ids =
      for message <- chat.messages, attachment <- message.attachments, do: attachment.id

    pending_ids =
      case chat.pending_turn do
        nil -> []
        pending_turn -> Enum.map(pending_turn.attachments, & &1.id)
      end

    Enum.uniq(message_ids ++ pending_ids)
  end

  @spec update_assistant(t(), String.t()) :: t()
  def update_assistant(chat, text) when is_binary(text),
    do: update_assistant(chat, "assistant-message", text)

  @spec update_assistant(t(), String.t(), String.t()) :: t()
  def update_assistant(chat, item_id, text)
      when is_binary(item_id) and is_binary(text) do
    if valid_runner_item_id?(item_id) do
      update_last_assistant(chat, fn message ->
        update_assistant_message(message, item_id, text)
      end)
    else
      chat
    end
  end

  def update_assistant(chat, _item_id, _text), do: chat

  @spec update_progress(t(), String.t(), progress_kind(), String.t()) :: t()
  def update_progress(chat, item_id, kind, text)
      when is_binary(item_id) and kind in [:reasoning, :activity, :status] and is_binary(text) do
    if valid_runner_item_id?(item_id) do
      case normalize_progress_content(text) do
        "" -> chat
        content -> update_last_assistant(chat, &upsert_progress(&1, item_id, kind, content))
      end
    else
      chat
    end
  end

  def update_progress(chat, _item_id, _kind, _text), do: chat

  @doc """
  Appends a `codex-image:` reference for a generated image the runner saved during this turn
  (ADR 007, Decision 4). A file the reply already names is left alone, so the model's own
  in-place reference keeps its position and only an unreferenced file lands at the end.
  """
  @spec append_generated_image(t(), String.t()) :: t()
  def append_generated_image(%{thread_id: thread_id} = chat, file)
      when is_binary(thread_id) and is_binary(file) and file != "" do
    update_last_assistant(chat, &append_reference(&1, thread_id, file))
  end

  def append_generated_image(chat, _file), do: chat

  @spec complete(t()) :: t()
  def complete(chat) do
    chat
    |> update_last_assistant(&%{&1 | streaming: false})
    |> Map.merge(%{busy: false, pending_turn: nil})
  end

  @spec fail(t(), String.t()) :: t()
  def fail(chat, message) do
    chat
    |> update_last_assistant(&%{&1 | streaming: false})
    |> Map.merge(%{busy: false, pending_turn: nil, error: message})
  end

  @spec continuation_prompt(t()) :: {:ok, String.t(), t()} | {:error, :none | :already_attempted}
  def continuation_prompt(%{pending_turn: nil}), do: {:error, :none}

  def continuation_prompt(%{pending_turn: %{continuation_attempted: true}}),
    do: {:error, :already_attempted}

  def continuation_prompt(%{pending_turn: pending_turn, thread_id: thread_id} = chat) do
    prompt =
      if is_nil(thread_id) do
        pending_turn.prompt
      else
        "Continue the previous answer to the user's latest request. Do not repeat text already shown."
      end

    {:ok, prompt, put_in(chat, [:pending_turn, :continuation_attempted], true)}
  end

  defp message(id, role, content, streaming) do
    %{
      id: id,
      role: role,
      content: content,
      streaming: streaming,
      update_count: 0,
      active_item_id: nil,
      progress: [],
      attachments: []
    }
  end

  defp snapshot_version(messages, pending_turn) do
    pending_photos = if pending_turn, do: pending_turn.attachments, else: []

    if Enum.any?(messages, &(&1.attachments != [])) or pending_photos != [],
      do: @snapshot_version,
      else: @photo_free_snapshot_version
  end

  defp snapshot_message(message, @snapshot_version) do
    message
    |> snapshot_message_fields()
    |> Map.put("attachments", Enum.map(message.attachments, &snapshot_attachment/1))
  end

  defp snapshot_message(message, _photo_free_version), do: snapshot_message_fields(message)

  defp snapshot_message_fields(message) do
    %{
      "id" => message.id,
      "role" => Atom.to_string(message.role),
      "content" => message.content,
      "update_count" => message.update_count,
      "active_item_id" => message.active_item_id,
      "progress" => Enum.map(message.progress, &snapshot_progress_item/1)
    }
  end

  defp snapshot_attachment(%{id: id, content_type: content_type, bytes: bytes}) do
    %{"id" => id, "content_type" => content_type, "bytes" => bytes}
  end

  defp snapshot_progress_item(%{item_id: item_id, kind: kind, content: content}) do
    %{"item_id" => item_id, "kind" => Atom.to_string(kind), "content" => content}
  end

  # An old snapshot names any model id of its era. Keeping its tier means per-conversation settle keeps
  # working; anything without a known tier takes the preferred model.
  defp upgraded_model(nil), do: Settings.preferred_model()

  defp upgraded_model(model) when is_binary(model),
    do: ModelAccess.tier_latest(model) || Settings.preferred_model()

  defp upgraded_model(invalid), do: invalid

  defp upgrade_message(message) when is_map(message) do
    message
    |> Map.put_new("active_item_id", nil)
    |> Map.put_new("progress", [])
    |> Map.put_new("attachments", [])
  end

  defp upgrade_message(message), do: message

  defp upgrade_pending_turn(pending_turn) when is_map(pending_turn),
    do: Map.put_new(pending_turn, "attachments", [])

  defp upgrade_pending_turn(pending_turn), do: pending_turn

  defp snapshot_pending_turn(nil, _version), do: nil

  defp snapshot_pending_turn(
         %{
           prompt: prompt,
           assistant_message_id: assistant_message_id,
           continuation_attempted: continuation_attempted
         } = pending_turn,
         version
       ) do
    fields = %{
      "prompt" => prompt,
      "assistant_message_id" => assistant_message_id,
      "continuation_attempted" => continuation_attempted
    }

    if version == @snapshot_version,
      do:
        Map.put(fields, "attachments", Enum.map(pending_turn.attachments, &snapshot_attachment/1)),
      else: fields
  end

  defp restore_messages(messages) do
    piped_outcome =
      Enum.reduce_while(messages, {:ok, [], 1}, fn snapshot, {:ok, restored, expected_id} ->
        case restore_message(snapshot, expected_id) do
          {:ok, message} -> {:cont, {:ok, [message | restored], expected_id + 1}}
          :error -> {:halt, :error}
        end
      end)

    case piped_outcome do
      {:ok, restored, _next_id} -> validate_roles(Enum.reverse(restored))
      :error -> :error
    end
  end

  defp restore_message(
         %{
           "id" => id,
           "role" => role,
           "content" => content,
           "update_count" => update_count,
           "active_item_id" => active_item_id,
           "progress" => progress,
           "attachments" => attachments
         },
         id
       )
       when role in ["visitor", "assistant"] and is_binary(content) and
              byte_size(content) <= @max_content_bytes and is_integer(update_count) and
              update_count >= 0 do
    with true <- valid_active_item_id?(active_item_id),
         {:ok, restored_progress} <- restore_progress(progress),
         {:ok, restored_attachments} <- restore_attachments(attachments, role) do
      {:ok,
       %{
         id: id,
         role: if(role == "visitor", do: :visitor, else: :assistant),
         content: content,
         streaming: false,
         update_count: update_count,
         active_item_id: active_item_id,
         progress: restored_progress,
         attachments: restored_attachments
       }}
    else
      _invalid -> :error
    end
  end

  defp restore_message(_snapshot, _expected_id), do: :error

  defp restore_attachments(attachments, "visitor")
       when is_list(attachments) and length(attachments) <= @max_attachments do
    restored = Enum.map(attachments, &restore_attachment/1)

    if Enum.all?(restored, &match?({:ok, _attachment}, &1)),
      do: {:ok, Enum.map(restored, fn {:ok, attachment} -> attachment end)},
      else: :error
  end

  defp restore_attachments([], "assistant"), do: {:ok, []}
  defp restore_attachments(_attachments, _role), do: :error

  defp restore_attachment(%{"id" => id, "content_type" => content_type, "bytes" => bytes}) do
    attachment = %{id: id, content_type: content_type, bytes: bytes}

    if Attachment.valid_attachment?(attachment), do: {:ok, attachment}, else: :error
  end

  defp restore_attachment(_attachment), do: :error

  defp validate_roles(messages) do
    roles = Enum.map(messages, & &1.role)

    expected_roles =
      [:visitor, :assistant]
      |> Stream.cycle()
      |> Enum.take(length(roles))

    if roles == expected_roles do
      {:ok, messages}
    else
      :error
    end
  end

  # The reply of an in-flight turn is still being written, as it is when the turn is submitted, so it streams
  # again after a restore. Only the streaming flag changes: a finished reply is restored as final.
  defp mark_pending_streaming(messages, nil), do: messages

  defp mark_pending_streaming(messages, %{assistant_message_id: assistant_message_id}) do
    Enum.map(messages, fn
      %{id: ^assistant_message_id} = message -> %{message | streaming: true}
      message -> message
    end)
  end

  defp next_id([]), do: 1
  defp next_id(messages), do: List.last(messages).id + 1

  defp valid_snapshot_thread?(nil, _messages), do: true
  defp valid_snapshot_thread?(thread_id, _messages), do: valid_thread_id?(thread_id)

  defp valid_thread_id?(thread_id) when is_binary(thread_id) do
    byte_size(thread_id) in 1..@max_thread_id_bytes
  end

  defp valid_thread_id?(_thread_id), do: false

  defp valid_model?(model) when is_binary(model), do: byte_size(model) in 1..@max_model_bytes
  defp valid_model?(_model), do: false

  defp valid_runner_item_id?(item_id) when is_binary(item_id),
    do: byte_size(item_id) in 1..@max_runner_item_id_bytes

  defp valid_runner_item_id?(_item_id), do: false

  defp valid_active_item_id?(nil), do: true
  defp valid_active_item_id?(item_id), do: valid_runner_item_id?(item_id)

  defp restore_progress(progress)
       when is_list(progress) and length(progress) <= @max_progress_items do
    outcome =
      Enum.reduce_while(progress, {:ok, []}, fn progress_item, {:ok, restored} ->
        case restore_progress_item(progress_item) do
          {:ok, item} -> {:cont, {:ok, [item | restored]}}
          :error -> {:halt, :error}
        end
      end)

    case outcome do
      {:ok, restored} ->
        restored = Enum.reverse(restored)

        if Enum.uniq_by(restored, & &1.item_id) == restored, do: {:ok, restored}, else: :error

      :error ->
        :error
    end
  end

  defp restore_progress(_progress), do: :error

  defp restore_progress_item(%{"item_id" => item_id, "kind" => kind, "content" => content})
       when kind in ["reasoning", "activity", "status"] and is_binary(content) and
              byte_size(content) in 1..@max_progress_content_bytes do
    if valid_runner_item_id?(item_id) do
      {:ok, %{item_id: item_id, kind: String.to_existing_atom(kind), content: content}}
    else
      :error
    end
  end

  defp restore_progress_item(_progress_item), do: :error

  defp valid_pending_turn?(nil, _messages, false), do: true

  defp valid_pending_turn?(%{} = pending_turn, messages, true) do
    match?(
      {:ok, _pending_turn},
      restore_pending_turn(snapshot_pending_turn(pending_turn, @snapshot_version), messages)
    )
  end

  defp valid_pending_turn?(_pending_turn, _messages, _busy), do: false

  defp restore_pending_turn(nil, _messages), do: {:ok, nil}

  defp restore_pending_turn(
         %{
           "prompt" => prompt,
           "assistant_message_id" => assistant_message_id,
           "continuation_attempted" => continuation_attempted,
           "attachments" => attachments
         },
         messages
       )
       when is_binary(prompt) and byte_size(prompt) <= @max_content_bytes and
              (prompt != "" or attachments != []) and
              is_integer(assistant_message_id) and is_boolean(continuation_attempted) do
    with {:ok, restored_attachments} <- restore_attachments(attachments, "visitor"),
         %{id: ^assistant_message_id, role: :assistant} <- List.last(messages) do
      {:ok,
       %{
         prompt: prompt,
         assistant_message_id: assistant_message_id,
         continuation_attempted: continuation_attempted,
         attachments: restored_attachments
       }}
    else
      _other -> :error
    end
  end

  defp restore_pending_turn(_pending_turn, _messages), do: :error

  defp update_last_assistant(chat, update) do
    %{chat | messages: List.update_at(chat.messages, -1, update)}
  end

  defp append_reference(message, thread_id, file) do
    reference = "codex-image:#{thread_id}/#{file}"

    if String.contains?(message.content, reference) do
      message
    else
      with_appended_reference(message, reference)
    end
  end

  defp with_appended_reference(message, reference) do
    appended = message.content <> "\n\n![Generated image](#{reference})"

    if byte_size(appended) <= @max_content_bytes,
      do: %{message | content: appended},
      else: message
  end

  defp update_assistant_message(message, item_id, text) do
    cond do
      message.active_item_id == item_id and message.content == text ->
        message

      message.active_item_id == item_id ->
        %{message | content: text, update_count: message.update_count + 1}

      message.content == "" ->
        %{
          message
          | active_item_id: item_id,
            content: text,
            update_count: message.update_count + 1
        }

      true ->
        message
        |> upsert_progress(
          message.active_item_id || "assistant-message",
          :status,
          message.content
        )
        |> Map.merge(%{
          active_item_id: item_id,
          content: text,
          update_count: message.update_count + 1
        })
    end
  end

  defp upsert_progress(message, item_id, kind, content) do
    progress_item = %{item_id: item_id, kind: kind, content: content}

    progress =
      case Enum.find_index(message.progress, &(&1.item_id == item_id)) do
        nil ->
          message.progress
          |> Enum.concat([progress_item])
          |> Enum.take(-@max_progress_items)

        index ->
          List.replace_at(message.progress, index, progress_item)
      end

    %{message | progress: progress}
  end

  defp normalize_progress_content(text) do
    text
    |> String.trim()
    |> String.slice(0, @max_progress_content_bytes)
  end
end
