defmodule BnestApp.Backup.ChatPhotosBackupTest do
  # The chat photos a backup holds, on real files: the live photo folder beside a test database, a backup folder
  # beside the artifact, and the Scheduler's own task. Every owner is a synthetic test identity.
  use ExUnit.Case, async: false

  alias BnestApp.Backup
  alias BnestApp.Backup.Adapters.ScheduledBackupTask
  alias BnestApp.Backup.Domain.Receipt
  alias BnestApp.Backup.Domain.RestoreDrillReport
  alias BnestApp.CodexChat
  alias BnestApp.CodexChat.Adapters.AttachmentFiles
  alias BnestApp.FamilyChat
  alias BnestApp.Release.Migrations.PersistentSchedules
  alias BnestApp.Scheduler
  alias BnestApp.Storage
  alias BnestApp.Storage.Adapters.FileConfigStore
  alias BnestApp.Storage.Adapters.SqliteCoordinator
  alias BnestApp.TestRuntimeRoot

  @now ~U[2026-08-30 20:00:00Z]
  @owner_one "test-user-photo-one"
  @owner_two "test-user-photo-two"

  setup do
    runtime = TestRuntimeRoot.create!("chat-photos-backup")
    database_directory = Path.join(runtime.sqlite_path, "database")
    temporary_root = canonical_temporary_root()
    backup_directory = Path.join(temporary_root, "bnest-photos-backup-#{runtime.run_id}")
    config_path = Path.join(temporary_root, "bnest-photos-backup-config-#{runtime.run_id}.json")
    storage_config_path = Path.join(runtime.path, "storage-config/storage.json")
    System.put_env("BNEST_BACKUP_CONFIG", config_path)
    System.put_env("BNEST_STORAGE_CONFIG", storage_config_path)
    {:ok, _storage} = Storage.persist_directory(database_directory)
    :ok = SqliteCoordinator.ensure_started!(Path.join(database_directory, "bnest.sqlite3"))
    :ok = PersistentSchedules.apply_and_verify!(@now)
    FileConfigStore.activate_sqlite_primary!()
    # The restore reads the canonical room, which the chat creates on first use.
    FamilyChat.ensure_ready!()

    on_exit(fn ->
      SqliteCoordinator.stop()
      System.delete_env("BNEST_BACKUP_CONFIG")
      System.delete_env("BNEST_STORAGE_CONFIG")
      File.rm_rf(backup_directory)
      File.rm(config_path)
      AttachmentFiles.prune(@owner_one, [], 0)
      AttachmentFiles.prune(@owner_two, [], 0)
      TestRuntimeRoot.cleanup!(runtime)
    end)

    %{backup_directory: backup_directory}
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: A backup holds the photos the chat references
  test "a scheduled backup holds every chat photo, in a folder per owner, and counts them",
       context do
    {:ok, location} = Backup.save_destination(context.backup_directory)
    photo_one = store_photo!(@owner_one)
    photo_two = store_photo!(@owner_two)

    {:ok, receipt} = run_scheduled(location)

    assert receipt["attachmentFiles"] == 2
    assert receipt["attachmentBytes"] == byte_size(png()) * 2

    folder =
      Receipt.attachments_path(Path.join(context.backup_directory, receipt["artifactBasename"]))

    for {owner, photo} <- [{@owner_one, photo_one}, {@owner_two, photo_two}] do
      copy = Path.join([folder, owner_hash(owner), photo.id <> ".png"])
      assert File.regular?(copy)
      assert File.read!(copy) == png()
      assert mode(copy) == 0o600
    end

    assert mode(folder) == 0o700
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: A photo copy failure still backs up the database and says photos are incomplete
  test "an unreadable chat photo still backs up the database and flags the photos incomplete",
       context do
    {:ok, location} = Backup.save_destination(context.backup_directory)
    photo = store_photo!(@owner_one)
    File.chmod!(photo_path(@owner_one, photo.id), 0o000)

    assert {:ok, receipt} = run_scheduled(location)
    assert receipt["attachmentsIncomplete"] == "io_failed"
    refute Map.has_key?(receipt, "attachmentFiles")
    assert Path.wildcard(Path.join(context.backup_directory, "*.receipt.json")) != []
    assert Path.wildcard(Path.join(context.backup_directory, "*.sqlite3")) != []
    assert Path.wildcard(Path.join(context.backup_directory, "*.attachments*")) == []
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: A backup whose photos were incomplete restores its database and says so
  test "a backup whose photos were incomplete restores its database and prints the incomplete line",
       context do
    {:ok, location} = Backup.save_destination(context.backup_directory)
    photo = store_photo!(@owner_one)
    File.chmod!(photo_path(@owner_one, photo.id), 0o000)
    assert {:ok, receipt} = run_scheduled(location)
    artifact = Path.join(context.backup_directory, receipt["artifactBasename"])

    assert {:ok, %{evidence: evidence}} = Backup.restore(%{path: artifact})

    assert %{exit_status: 0, lines: lines} =
             RestoreDrillReport.report({:restored, evidence, []})

    assert "Photos: incomplete in this backup (io_failed)" in lines
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: A photo deleted after the backup still restores from it
  test "a backup restores its photos after the live photo is deleted", context do
    {:ok, location} = Backup.save_destination(context.backup_directory)
    photo = store_photo!(@owner_one)
    {:ok, receipt} = run_scheduled(location)
    artifact = Path.join(context.backup_directory, receipt["artifactBasename"])

    assert :ok = AttachmentFiles.delete(@owner_one, photo.id)

    assert {:ok, %{evidence: evidence}} = Backup.restore(%{path: artifact})
    assert %{"photos" => %{"files" => 1, "bytes" => bytes}} = Jason.decode!(evidence)
    assert bytes == byte_size(png())
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: Retention removes a dropped backup's photo folder and keeps links shared with retained ones
  test "retention removes a dropped backup's photo folder and keeps the photos the retained ones share",
       context do
    {:ok, location} = Backup.save_destination(context.backup_directory)
    photo = store_photo!(@owner_one)

    artifacts =
      for day <- 0..7 do
        now = DateTime.add(@now, -day * 86_400, :second)
        {:ok, artifact} = Backup.run(deadline: now, destination_directory: location.directory)

        {:ok, _receipt} =
          Backup.record_receipt(
            claim("photos-retention-#{day}", location),
            location,
            now,
            artifact
          )

        artifact
      end

    oldest = List.last(artifacts)
    newest = hd(artifacts)
    assert File.dir?(Receipt.attachments_path(oldest.path))

    {:ok, _kept} = Backup.retain_owned(location.directory)

    refute File.exists?(oldest.path)
    refute File.exists?(Receipt.attachments_path(oldest.path))
    assert File.dir?(Receipt.attachments_path(newest.path))

    assert File.regular?(
             Path.join([
               Receipt.attachments_path(newest.path),
               owner_hash(@owner_one),
               photo.id <> ".png"
             ])
           )
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: A legacy backup with no photo folder restores with no photos
  test "a backup written before photos were backed up restores with no photos", context do
    {:ok, location} = Backup.save_destination(context.backup_directory)
    store_photo!(@owner_one)
    {:ok, receipt} = run_scheduled(location)
    artifact = Path.join(context.backup_directory, receipt["artifactBasename"])
    File.rm_rf!(Receipt.attachments_path(artifact))

    # A receipt written before photos were backed up carries neither photo key.
    legacy = receipt |> Map.drop(["attachmentFiles", "attachmentBytes"])
    File.write!(Receipt.path(artifact), Jason.encode!(legacy))

    assert {:ok, %{evidence: evidence}} = Backup.restore(%{path: artifact})
    assert %{"photos" => nil} = Jason.decode!(evidence)
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: The drill refuses a backup photo folder that is not as written
  test "retention keeps a photo folder whose artifact is still beside it, though no owned receipt names it",
       context do
    File.mkdir_p!(context.backup_directory)

    File.write!(
      Path.join(context.backup_directory, "bnest-prod-20260830T200000Z-kept.sqlite3"),
      "artifact"
    )

    folder = Path.join(context.backup_directory, "bnest-prod-20260830T200000Z-kept.attachments")
    write_photo(folder)

    assert {:ok, _kept} = Backup.retain_owned(context.backup_directory)
    assert File.dir?(folder)
  end

  test "retention removes a photo folder with neither its artifact nor its receipt beside it",
       context do
    File.mkdir_p!(context.backup_directory)
    folder = Path.join(context.backup_directory, "bnest-prod-20260830T200000Z-gone.attachments")
    write_photo(folder)

    assert {:ok, _kept} = Backup.retain_owned(context.backup_directory)
    refute File.exists?(folder)
  end

  test "retention removes a partial photo folder that is not the in-flight run's", context do
    File.mkdir_p!(context.backup_directory)

    foreign =
      Path.join(
        context.backup_directory,
        "bnest-prod-20260830T200000Z-foreign.attachments.partial"
      )

    write_photo(foreign)

    assert {:ok, _kept} = Backup.retain_owned(context.backup_directory, "current-run")
    refute File.exists?(foreign)
  end

  test "retention keeps the in-flight run's partial photo folder", context do
    File.mkdir_p!(context.backup_directory)

    inflight =
      Path.join(
        context.backup_directory,
        "bnest-prod-20260830T200000Z-current-run.attachments.partial"
      )

    write_photo(inflight)

    assert {:ok, _kept} = Backup.retain_owned(context.backup_directory, "current-run")
    assert File.dir?(inflight)
  end

  test "a restore refuses a photo that is a symbolic link", context do
    %{artifact: artifact, photo_file: photo_file} = backup_with_photo!(context)
    File.rm!(photo_file)
    File.ln_s!("/etc/hostname", photo_file)

    assert {:error, :photos_unreadable} = Backup.restore(%{path: artifact})
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: The drill refuses a backup photo folder that is not as written
  test "a restore refuses a photo folder that is a symbolic link", context do
    %{artifact: artifact, owner_folder: owner_folder} = backup_with_photo!(context)
    File.rm_rf!(owner_folder)
    File.ln_s!(System.tmp_dir!(), owner_folder)

    assert {:error, :photos_unreadable} = Backup.restore(%{path: artifact})
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: The drill refuses a backup photo folder that is not as written
  test "a restore refuses a file in the photo folder that is not a photo", context do
    %{artifact: artifact, owner_folder: owner_folder} = backup_with_photo!(context)
    File.write!(Path.join(owner_folder, "notes.txt"), "not a photo")

    assert {:error, :photos_unreadable} = Backup.restore(%{path: artifact})
  end

  defp claim(run_id, location) do
    %{
      schedule_key: "prod-sqlite-backup-daily",
      claim_kind: "setup",
      claim_key: "setup:" <> location.destination_id,
      scheduled_for: nil,
      run_id: run_id,
      schedule_revision: 1
    }
  end

  # A photo folder as a backup writes one: an owner folder holding one photo copy, mode aside.
  defp write_photo(folder) do
    owner = Path.join(folder, String.duplicate("a", 64))
    File.mkdir_p!(owner)
    File.write!(Path.join(owner, String.duplicate("1", 32) <> ".png"), "photo")
  end

  defp canonical_temporary_root do
    # Test-only: the command needs the runner's PATH and home directory, and it passes no secret.
    # Reason: realpath needs the runner's PATH to resolve the temp root; the command passes no secret.
    {resolved, 0} = System.cmd("realpath", [System.tmp_dir!()])
    # credo:disable-for-previous-line Credo.Check.Warning.LeakyEnvironment
    String.trim(resolved)
  end

  defp run_scheduled(location) do
    {:ok, claim} =
      Scheduler.claim_setup("prod-sqlite-backup-daily", location.destination_id, @now)

    ScheduledBackupTask.execute(claim, @now)
  end

  defp backup_with_photo!(context) do
    {:ok, location} = Backup.save_destination(context.backup_directory)
    photo = store_photo!(@owner_one)
    {:ok, receipt} = run_scheduled(location)
    artifact = Path.join(context.backup_directory, receipt["artifactBasename"])
    folder = Receipt.attachments_path(artifact)
    owner_folder = Path.join(folder, owner_hash(@owner_one))

    %{
      artifact: artifact,
      owner_folder: owner_folder,
      photo_file: Path.join(owner_folder, photo.id <> ".png")
    }
  end

  defp store_photo!(owner) do
    {:ok, [photo]} = CodexChat.store_attachments(owner, [png()])
    photo
  end

  defp photo_path(owner, id), do: AttachmentFiles.path(owner, id) |> elem(1)

  defp owner_hash(owner), do: :crypto.hash(:sha256, owner) |> Base.encode16(case: :lower)

  defp mode(path), do: path |> File.stat!() |> Map.fetch!(:mode) |> Bitwise.band(0o777)

  defp png,
    do:
      Base.decode64!(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
      )
end
