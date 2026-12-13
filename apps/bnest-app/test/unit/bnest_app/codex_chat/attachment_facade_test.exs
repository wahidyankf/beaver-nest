defmodule BnestApp.CodexChat.AttachmentFacadeTest do
  # The photo facade over the in-memory store. The store is a named Agent for this test alone.
  use ExUnit.Case, async: false

  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor removes an attached photo before sending
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A file that is not a photo is never kept
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A photo over 5 MiB is refused with a message
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Deleting a conversation removes its photos
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Clearing the chat removes its photos

  alias BnestApp.CodexChat
  alias BnestApp.CodexChat.Domain.{Attachment, Conversations, Transcript}
  alias BnestApp.Test.InMemory.AgentSession, as: InMemoryAgentSession
  alias BnestApp.Test.InMemory.AttachmentStore, as: InMemoryAttachmentStore

  @owner "test-user-attachments"
  @other "test-user-attachments-other"
  @png Base.decode64!(
         "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
       )
  @jpeg Base.decode64!(
          "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAAQABADAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q=="
        )

  # Accepts the first write and refuses every later one, so a test can reach the rollback.
  defmodule FailSecondPut do
    @moduledoc false
    @behaviour BnestApp.CodexChat.Ports.AttachmentStore

    alias BnestApp.Test.InMemory.AttachmentStore, as: Store

    @impl true
    def read_upload(path), do: Store.read_upload(path)

    @impl true
    def put(owner, extension, bytes) do
      case Agent.get_and_update(__MODULE__, fn writes -> {writes, writes + 1} end) do
        0 -> Store.put(owner, extension, bytes)
        _later -> {:error, :write_failed}
      end
    end

    @impl true
    defdelegate read(owner, id, max_bytes), to: Store

    @impl true
    defdelegate path(owner, id), to: Store

    @impl true
    defdelegate delete(owner, id), to: Store

    @impl true
    defdelegate prune(owner, keep_ids, min_age_seconds), to: Store
  end

  # Refuses every delete and every prune, so a test can see the error reach the caller.
  defmodule FailingRemoval do
    @moduledoc false
    @behaviour BnestApp.CodexChat.Ports.AttachmentStore

    alias BnestApp.Test.InMemory.AttachmentStore, as: Store

    @impl true
    defdelegate read_upload(path), to: Store

    @impl true
    defdelegate put(owner, extension, bytes), to: Store

    @impl true
    defdelegate read(owner, id, max_bytes), to: Store

    @impl true
    defdelegate path(owner, id), to: Store

    @impl true
    def delete(_owner, _id), do: {:error, :write_failed}

    @impl true
    def prune(_owner, _keep_ids, _min_age_seconds), do: {:error, :write_failed}
  end

  setup do
    InMemoryAttachmentStore.install()

    start_supervised!(%{
      id: FailSecondPut,
      start: {Agent, :start_link, [fn -> 0 end, [name: FailSecondPut]]}
    })

    :ok
  end

  test "stores each photo in upload order and reports its type and size" do
    assert {:ok, [first, second]} = CodexChat.store_attachments(@owner, [@png, @jpeg])

    assert %{content_type: "image/png", bytes: bytes} = first
    assert bytes == byte_size(@png)
    assert second.content_type == "image/jpeg"
    assert Enum.sort(InMemoryAttachmentStore.files(@owner)) == Enum.sort([first.id, second.id])
  end

  test "keeps nothing when an upload is refused" do
    assert CodexChat.store_attachments(@owner, [@png, "<html></html>"]) == {:error, :unsupported}
    assert InMemoryAttachmentStore.files(@owner) == []
  end

  test "counts the photos a message already carries" do
    assert CodexChat.store_attachments(@owner, [@png], existing: 4) == {:error, :too_many}
    assert {:ok, [_photo]} = CodexChat.store_attachments(@owner, [@png], existing: 3)
  end

  test "removes the photos already written when a later write fails" do
    assert CodexChat.store_attachments(@owner, [@png, @jpeg], attachment_store: FailSecondPut) ==
             {:error, :write_failed}

    assert InMemoryAttachmentStore.files(@owner) == []
  end

  test "reads a kept photo back with its sniffed type, and refuses every other request" do
    {:ok, [photo]} = CodexChat.store_attachments(@owner, [@png])

    assert CodexChat.attachment(@owner, photo.id) == {:ok, "image/png", @png}
    assert CodexChat.attachment(@other, photo.id) == :error
    assert CodexChat.attachment(@owner, "not-an-id") == :error
    assert CodexChat.attachment(@owner, BnestApp.Entropy.hex_id()) == :error
  end

  test "refuses a stored file whose bytes are no photo, or that is larger than a photo may be" do
    {:ok, text_id} = InMemoryAttachmentStore.put(@owner, "png", "<html></html>")
    assert CodexChat.attachment(@owner, text_id) == :error

    oversized = @png <> :binary.copy(<<0>>, Attachment.max_bytes())
    {:ok, large_id} = InMemoryAttachmentStore.put(@owner, "png", oversized)
    assert CodexChat.attachment(@owner, large_id) == :error
  end

  test "paths and availability follow what the store keeps" do
    {:ok, [photo]} = CodexChat.store_attachments(@owner, [@png])

    assert {:ok, "/synthetic/attachments/" <> _name} = CodexChat.attachment_path(@owner, photo.id)
    assert CodexChat.attachment_available?(@owner, photo.id)
    refute CodexChat.attachment_available?(@owner, BnestApp.Entropy.hex_id())
    assert CodexChat.attachment_path(@owner, "not-an-id") == :error

    InMemoryAttachmentStore.remove_file(@owner, photo.id)
    refute CodexChat.attachment_available?(@owner, photo.id)
  end

  test "discarding removes the named photos only" do
    {:ok, [first, second]} = CodexChat.store_attachments(@owner, [@png, @jpeg])

    assert CodexChat.discard_attachments(@owner, [first]) == :ok
    assert InMemoryAttachmentStore.files(@owner) == [second.id]
  end

  test "deleting named ids removes those photos at once, whatever their age" do
    {:ok, [first, second]} = CodexChat.store_attachments(@owner, [@png, @jpeg])

    assert CodexChat.delete_attachments(@owner, [first.id]) == :ok
    assert InMemoryAttachmentStore.files(@owner) == [second.id]
  end

  test "a failed delete or prune is reported to the caller" do
    {:ok, [photo]} = CodexChat.store_attachments(@owner, [@png])
    conversations = Conversations.new(id: "chat-1", now: ~U[2026-09-01 00:00:00Z])

    assert CodexChat.delete_attachments(@owner, [photo.id], attachment_store: FailingRemoval) ==
             {:error, :write_failed}

    assert CodexChat.prune_attachments(@owner, conversations, attachment_store: FailingRemoval) ==
             {:error, :write_failed}
  end

  test "a sweep keeps an orphan photo younger than the grace period" do
    {:ok, [photo]} = CodexChat.store_attachments(@owner, [@png])
    conversations = Conversations.new(id: "chat-1", now: ~U[2026-09-01 00:00:00Z])

    assert CodexChat.prune_attachments(@owner, conversations) == {:ok, 0}
    assert InMemoryAttachmentStore.files(@owner) == [photo.id]
  end

  test "pruning keeps the photos a conversation references and the ids it is given" do
    {:ok, [kept, pending, orphan]} = CodexChat.store_attachments(@owner, [@png, @jpeg, @png])
    {:ok, chat} = Transcript.submit(Transcript.new(), "Describe", [kept])

    conversations =
      Conversations.new(id: "chat-1", transcript: chat, now: ~U[2026-09-01 00:00:00Z])

    assert CodexChat.prune_attachments(@owner, conversations,
             keep: [pending.id],
             min_age_seconds: 0
           ) ==
             {:ok, 1}

    assert Enum.sort(InMemoryAttachmentStore.files(@owner)) == Enum.sort([kept.id, pending.id])
    refute orphan.id in InMemoryAttachmentStore.files(@owner)
  end

  test "pruning with no composer photos to keep uses the configured store" do
    {:ok, [photo]} = CodexChat.store_attachments(@owner, [@png])
    conversations = Conversations.new(id: "chat-1", now: ~U[2026-09-01 00:00:00Z])

    assert CodexChat.prune_attachments(@owner, conversations, min_age_seconds: 0) == {:ok, 1}
    refute photo.id in InMemoryAttachmentStore.files(@owner)
  end

  # The page checks each photo once, when it loads or a change adds a photo, and renders from that result. The
  # stream itself is proven by the unit behaviour driver.
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A streamed reply does not read the photo files
  test "an availability check reads its photo once, so a page renders from one check per photo" do
    {:ok, [first, second]} = CodexChat.store_attachments(@owner, [@png, @jpeg])
    InMemoryAttachmentStore.reset_reads()

    assert CodexChat.attachment_available?(@owner, first.id)
    assert CodexChat.attachment_available?(@owner, second.id)
    assert InMemoryAttachmentStore.reads() == 2
  end

  test "the prompt goes to the agent with the photo paths, and only when there are photos" do
    {:ok, session} = InMemoryAgentSession.open(self(), nil, "gpt-6-luna", "medium", :read_only)
    transcript = Transcript.new()

    assert {:ok, ^transcript} =
             CodexChat.send_prompt(session, transcript, "Describe",
               agent_session: InMemoryAgentSession,
               images: ["/synthetic/a.png"]
             )

    assert_received {:agent_session, :images, ^session, ["/synthetic/a.png"]}
    assert_received {:agent_session, :prompt, ^session, "Describe"}

    assert {:ok, ^transcript} =
             CodexChat.send_prompt(session, transcript, "Plain",
               agent_session: InMemoryAgentSession
             )

    refute_received {:agent_session, :images, _session, _images}
  end
end
