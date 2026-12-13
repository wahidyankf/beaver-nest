defmodule BnestApp.Behaviour.ScheduledBackupsTest do
  @moduledoc """
  Unit bindings for the scheduled backup scenarios the home-page unit driver runs against the in-memory doubles,
  each test running the scenario's steps through that driver as the behaviour runner does.
  """

  # The stores are global to the VM, so these scenarios run sequentially.
  use ExUnit.Case, async: false

  alias BnestApp.Behaviour.TestIsolation.UnitAdapter
  alias BnestApp.Behaviour.UnitHomePageDriver, as: HomePageDriver
  alias BnestApp.Test.InMemory.ArtifactStore
  alias BnestApp.Test.InMemory.AttachmentArchive, as: InMemoryAttachmentArchive
  alias BnestApp.Test.InMemory.AttachmentStore, as: InMemoryAttachmentStore
  alias BnestApp.Test.InMemory.BackupConfigStore
  alias BnestApp.Test.InMemory.CapacityProbe
  alias BnestApp.Test.InMemory.DatabaseSnapshot
  alias BnestApp.Test.InMemory.IgnoreCheck
  alias BnestApp.Test.InMemory.MessagePublisher
  alias BnestApp.Test.InMemory.PushSender
  alias BnestApp.Test.InMemory.ReleaseEnvironment
  alias BnestApp.Test.InMemory.RoomStore
  alias BnestApp.Test.InMemory.ScheduleStore

  # The unit layer's fixed clock. The scenario runs from it, so the test never reads the system clock.
  @now ~U[2026-09-18 20:00:00Z]

  # The same isolation the behaviour runner gives each unit scenario, so this test starts from the state the
  # scenario does.
  defp start(driver, now) do
    RoomStore.install(now: now)
    ScheduleStore.install()
    BackupConfigStore.install()
    ArtifactStore.install()
    InMemoryAttachmentArchive.install()
    InMemoryAttachmentStore.install()
    DatabaseSnapshot.install()
    CapacityProbe.install()
    IgnoreCheck.install()
    ReleaseEnvironment.install()
    :ok = MessagePublisher.forget_published()
    :ok = PushSender.forget_sent()

    %{behaviour_driver: driver} |> UnitAdapter.prepare()
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: Reuse one scheduler across contexts
  test "reuse one scheduler across contexts" do
    context =
      start(HomePageDriver, @now)
      |> HomePageDriver.prepare_behaviour(:second_family_handler, [])
      |> HomePageDriver.perform_behaviour(:run_second_handler, [])

    assert HomePageDriver.behaviour_outcome?(context, :shared_execution, [])
    assert HomePageDriver.behaviour_outcome?(context, :shared_ledger_and_inventory, [])
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: A backup holds the photos the chat references
  test "a backup holds every chat photo the snapshot references and counts them" do
    context =
      start(HomePageDriver, @now)
      |> HomePageDriver.prepare_behaviour(:accepted_backup_claim, [])
      |> HomePageDriver.prepare_behaviour(:two_chat_photos, [])
      |> HomePageDriver.perform_behaviour(:run_backup_handler, [])

    assert HomePageDriver.behaviour_outcome?(context, :backup_holds_chat_photos, [])
    assert HomePageDriver.behaviour_outcome?(context, :receipt_counts_chat_photos, [2])
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: A photo copy failure still backs up the database and says photos are incomplete
  test "a photo copy failure still backs up the database and says photos are incomplete" do
    context =
      start(HomePageDriver, @now)
      |> HomePageDriver.prepare_behaviour(:accepted_backup_claim, [])
      |> HomePageDriver.prepare_behaviour(:unreadable_chat_photo, [])
      |> HomePageDriver.perform_behaviour(:run_backup_handler, [])

    assert HomePageDriver.behaviour_outcome?(context, :backup_kept_with_photos_incomplete, [])

    assert HomePageDriver.behaviour_outcome?(context, :receipt_says_photos_incomplete, [
             "io_failed"
           ])

    assert HomePageDriver.behaviour_outcome?(context, :no_partial_folder, [])
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: A photo deleted after the backup still restores from it
  test "a backup restores its photos after the live photo is deleted" do
    context =
      start(HomePageDriver, @now)
      |> HomePageDriver.prepare_behaviour(:drill_artifact_with_photo, [])
      |> HomePageDriver.prepare_behaviour(:live_photo_deleted, [])
      |> HomePageDriver.perform_behaviour(:restore_drill, ["artifact"])

    assert HomePageDriver.behaviour_outcome?(context, :drill_prints_photo_line, [
             "Photos readable: 1 ("
           ])
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: A backup whose photos were incomplete restores its database and says so
  test "a backup whose photos were incomplete restores its database and says so" do
    context =
      start(HomePageDriver, @now)
      |> HomePageDriver.prepare_behaviour(:drill_artifact_photos_incomplete, [])
      |> HomePageDriver.perform_behaviour(:restore_drill, ["artifact"])

    assert HomePageDriver.behaviour_outcome?(
             context,
             :drill_exit_zero_prints_line,
             ["Photos: incomplete in this backup (io_failed)"]
           )
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: Retention removes a dropped backup's photo folder and keeps links shared with retained ones
  test "retention removes a dropped backup's photo folder and keeps the photos retained backups share" do
    context =
      start(HomePageDriver, @now)
      |> HomePageDriver.prepare_behaviour(:accepted_backup_claim, [])
      |> HomePageDriver.prepare_behaviour(:retention_photo_backups, [])
      |> HomePageDriver.perform_behaviour(:retain_backups, [])

    assert HomePageDriver.behaviour_outcome?(context, :dropped_photo_folder_removed, [])
    assert HomePageDriver.behaviour_outcome?(context, :retained_backups_hold_photos, [])
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: A legacy backup with no photo folder restores with no photos
  test "a backup written before photos were backed up restores with no photos" do
    context =
      start(HomePageDriver, @now)
      |> HomePageDriver.prepare_behaviour(:drill_artifact_legacy, [])
      |> HomePageDriver.perform_behaviour(:restore_drill, ["artifact"])

    assert HomePageDriver.behaviour_outcome?(context, :drill_exit_zero_prints_line, [
             "Photos: none in this backup"
           ])
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: The drill refuses a backup photo folder that is not as written
  test "the drill refuses a photo folder that is a symbolic link to a folder outside it" do
    @now |> start_refused_drill(:drill_photo_folder_link) |> assert_drill_refused()
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: The drill refuses a backup photo folder that is not as written
  test "the drill refuses a photo that is a symbolic link" do
    @now |> start_refused_drill(:drill_photo_entry_link) |> assert_drill_refused()
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: The drill refuses a backup photo folder that is not as written
  test "the drill refuses a file in the photo folder that is not a photo" do
    @now |> start_refused_drill(:drill_photo_wrong_file) |> assert_drill_refused()
  end

  # Runs the drill against a backup whose photo folder holds one defect the given Given state makes.
  defp start_refused_drill(now, defect) do
    start(HomePageDriver, now)
    |> HomePageDriver.prepare_behaviour(:drill_artifact_with_photo, [])
    |> HomePageDriver.prepare_behaviour(defect, [])
    |> HomePageDriver.perform_behaviour(:restore_drill, ["artifact"])
  end

  defp assert_drill_refused(context) do
    assert HomePageDriver.behaviour_outcome?(context, :drill_nonzero_only_line, [
             "Restore drill: the backup photos could not be read."
           ])

    assert HomePageDriver.behaviour_outcome?(context, :destination_unchanged, [])
    assert HomePageDriver.behaviour_outcome?(context, :live_database_not_opened, [])
  end
end
