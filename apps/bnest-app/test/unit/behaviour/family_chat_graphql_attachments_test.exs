defmodule BnestApp.Behaviour.FamilyChatGraphqlAttachmentsTest do
  @moduledoc """
  Unit bindings for the image attachment scenarios of
  `family_chat_graphql.feature`. Each test runs the scenario's steps through
  the unit behaviour driver, which calls the production code on the
  in-memory doubles.
  """

  # The stores are global to the VM, so these scenarios run sequentially.
  use ExUnit.Case, async: false

  alias BnestApp.Behaviour.TestIsolation.UnitAdapter
  alias BnestApp.Behaviour.UnitFamilyChatDriver, as: FamilyChatDriver
  alias BnestApp.Test.InMemory.ArtifactStore
  alias BnestApp.Test.InMemory.AttachmentArchive, as: InMemoryAttachmentArchive
  alias BnestApp.Test.InMemory.AttachmentStore
  alias BnestApp.Test.InMemory.BackupConfigStore
  alias BnestApp.Test.InMemory.CapacityProbe
  alias BnestApp.Test.InMemory.DatabaseSnapshot
  alias BnestApp.Test.InMemory.IgnoreCheck
  alias BnestApp.Test.InMemory.MessagePublisher
  alias BnestApp.Test.InMemory.PushSender
  alias BnestApp.Test.InMemory.ReleaseEnvironment
  alias BnestApp.Test.InMemory.RoomStore
  alias BnestApp.Test.InMemory.ScheduleStore

  @now ~U[2026-09-18 20:00:00Z]

  # The same isolation the behaviour runner gives each unit scenario.
  defp start(driver, now) do
    RoomStore.install(now: now)
    ScheduleStore.install()
    BackupConfigStore.install()
    ArtifactStore.install()
    InMemoryAttachmentArchive.install()
    AttachmentStore.install()
    DatabaseSnapshot.install()
    CapacityProbe.install()
    IgnoreCheck.install()
    ReleaseEnvironment.install()
    :ok = MessagePublisher.forget_published()
    :ok = PushSender.forget_sent()

    %{behaviour_driver: driver, user_id: "test-user-family-chat-unit"}
    |> UnitAdapter.prepare()
    |> Map.put(:user_id, "test-user-family-chat-unit")
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/family_chat_graphql.feature: A member sends a photo-only message with uploaded attachment ids
  test "a member sends a photo-only message with uploaded attachment ids" do
    context =
      start(FamilyChatDriver, @now)
      |> FamilyChatDriver.perform_behaviour(:send_photo_message_fresh_id, [])

    assert FamilyChatDriver.behaviour_outcome?(context, :message_committed_with_attachments, [1])
    assert FamilyChatDriver.behaviour_outcome?(context, :room_has_one_message_for_client_id, [])
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/family_chat_graphql.feature: An empty family chat message without photos is rejected
  test "an empty family chat message without photos is rejected" do
    context =
      start(FamilyChatDriver, @now)
      |> FamilyChatDriver.perform_behaviour(:send_empty_message_fresh_id, [])

    assert FamilyChatDriver.behaviour_outcome?(context, :safe_error, ["VALIDATION_FAILED"])
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/family_chat_graphql.feature: A message naming another member's photo is rejected
  test "a message naming another member's photo is rejected" do
    context =
      start(FamilyChatDriver, @now)
      |> FamilyChatDriver.prepare_behaviour(:other_member_uploaded_photo, [])
      |> FamilyChatDriver.perform_behaviour(:send_message_naming_other_photo, [])

    assert FamilyChatDriver.behaviour_outcome?(context, :safe_error, ["VALIDATION_FAILED"])
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/family_chat_graphql.feature: A reply to a photo-only message previews as Photo
  test "a reply to a photo-only message previews as Photo" do
    context =
      start(FamilyChatDriver, @now)
      |> FamilyChatDriver.prepare_behaviour(:other_member_photo_message_sent, [])
      |> FamilyChatDriver.perform_behaviour(:reply_to_photo_message_fresh_id, [])

    assert FamilyChatDriver.behaviour_outcome?(context, :message_quoting_preview, ["Photo"])
  end
end
