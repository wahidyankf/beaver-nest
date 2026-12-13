defmodule BnestApp.CodexChat.TranscriptAttachmentsTest do
  use ExUnit.Case, async: true

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor sends a photo with a message and Codex receives it
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor sends a photo without a message
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A fifth photo is refused and the first four stay attached
  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A photo stays in the conversation after an automatic reconnect

  alias BnestApp.CodexChat.Domain.Transcript

  @photo %{id: "0123456789abcdef0123456789abcdef", content_type: "image/png", bytes: 12}
  @other_photo %{id: "fedcba9876543210fedcba9876543210", content_type: "image/jpeg", bytes: 40}

  test "a photo alone is a sendable visitor message" do
    assert {:ok, chat} = Transcript.submit(Transcript.new(), "", [@photo])

    assert [%{role: :visitor, content: "", attachments: [@photo]}, %{role: :assistant}] =
             chat.messages

    assert chat.pending_turn.attachments == [@photo]
    assert chat.pending_turn.prompt == ""
  end

  test "text and photos are sent together, with the text trimmed" do
    assert {:ok, chat} = Transcript.submit(Transcript.new(), "  Describe this  ", [@photo])
    assert hd(chat.messages).content == "Describe this"
    assert hd(chat.messages).attachments == [@photo]
  end

  test "an empty message without photos is refused" do
    assert {:error, _chat} = Transcript.submit(Transcript.new(), "   ")
  end

  test "more than four photos, or a photo that is not valid, is refused" do
    assert {:error, _chat} = Transcript.submit(Transcript.new(), "x", List.duplicate(@photo, 5))
    assert {:error, _chat} = Transcript.submit(Transcript.new(), "x", [%{@photo | bytes: 0}])
  end

  test "a busy transcript refuses a new message with photos" do
    {:ok, busy} = Transcript.submit(Transcript.new(), "one")
    assert {:error, _chat} = Transcript.submit(busy, "two", [@photo])
  end

  test "the snapshot keeps the photos of the message and of the pending turn" do
    {:ok, chat} = Transcript.submit(Transcript.new(), "Describe", [@photo])
    assert {:ok, snapshot} = Transcript.snapshot(chat)

    assert snapshot["version"] == 5
    assert [visitor, _assistant] = snapshot["messages"]

    photo = %{"id" => @photo.id, "content_type" => "image/png", "bytes" => 12}
    assert visitor["attachments"] == [photo]
    assert snapshot["pending_turn"]["attachments"] == [photo]

    assert {:ok, restored} = Transcript.restore(snapshot)
    assert hd(restored.messages).attachments == [@photo]
    assert restored.pending_turn.attachments == [@photo]
  end

  test "a version 4 snapshot restores with no photos" do
    {:ok, chat} = Transcript.submit(Transcript.new(), "Hello")
    {:ok, snapshot} = Transcript.snapshot(chat)

    legacy =
      snapshot
      |> Map.put("version", 4)
      |> Map.update!("messages", fn messages ->
        Enum.map(messages, &Map.delete(&1, "attachments"))
      end)
      |> Map.update!("pending_turn", &Map.delete(&1, "attachments"))

    assert {:ok, restored} = Transcript.restore(legacy)
    assert restored.pending_turn.attachments == []
    assert Enum.all?(restored.messages, &(&1.attachments == []))
  end

  test "a photo in a finished turn keeps the snapshot at version 5" do
    {:ok, busy} = Transcript.submit(Transcript.new(), "Describe", [@photo])

    assert {:ok, %{"version" => 5} = snapshot} = Transcript.snapshot(Transcript.complete(busy))
    assert {:ok, restored} = Transcript.restore(snapshot)
    assert hd(restored.messages).attachments == [@photo]
  end

  test "a snapshot whose pending turn has neither text nor photos is refused" do
    {:ok, chat} = Transcript.submit(Transcript.new(), "Hello")
    {:ok, snapshot} = Transcript.snapshot(chat)
    empty_turn = put_in(snapshot, ["pending_turn", "prompt"], "")

    assert Transcript.restore(empty_turn) == :error
  end

  test "a snapshot whose photos are invalid, or that gives an assistant photos, is refused" do
    {:ok, chat} = Transcript.submit(Transcript.new(), "Describe", [@photo])
    {:ok, snapshot} = Transcript.snapshot(chat)

    bad_id =
      put_in(snapshot, ["messages", Access.at(0), "attachments"], [
        %{"id" => "bad", "content_type" => "image/png", "bytes" => 12}
      ])

    assert Transcript.restore(bad_id) == :error

    assistant_photo =
      update_in(snapshot, ["messages", Access.at(1), "attachments"], fn _ ->
        [%{"id" => @photo.id, "content_type" => "image/png", "bytes" => 12}]
      end)

    assert Transcript.restore(assistant_photo) == :error
  end

  test "a snapshot with a malformed photo entry or malformed progress is refused" do
    {:ok, chat} = Transcript.submit(Transcript.new(), "Describe", [@photo])
    {:ok, snapshot} = Transcript.snapshot(chat)

    assert Transcript.restore(put_in(snapshot, ["messages", Access.at(0), "attachments"], [:bad])) ==
             :error

    assert Transcript.restore(put_in(snapshot, ["messages", Access.at(0), "progress"], "bad")) ==
             :error
  end

  test "the attachment ids name the photos of every message and the pending turn" do
    {:ok, busy} = Transcript.submit(Transcript.new(), "one", [@photo])
    assert Transcript.attachment_ids(busy) == [@photo.id]

    {:ok, next} = Transcript.submit(Transcript.complete(busy), "two", [@other_photo])
    assert Enum.sort(Transcript.attachment_ids(next)) == Enum.sort([@photo.id, @other_photo.id])
    assert Transcript.attachment_ids(Transcript.new()) == []
  end
end
