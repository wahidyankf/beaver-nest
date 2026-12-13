defmodule BnestApp.Test.ChatPhotoBackups do
  @moduledoc """
  Test-only fixtures and evidence for the chat photo scenarios of \`scheduled_backups.feature\`, shared by the
  unit and integration behaviour drivers. The layer is the one \`config :bnest_app, BnestApp.Backup\` selects
  (\`attachment_archive\`). In the unit layer a live photo is a file of the in-memory archive double's live
  folder, which is what a backup stages from, and a backup's photo copy is a file of that double; in the
  integration layer a live photo is stored by \`BnestApp.CodexChat\` and the copy is a real file. Every owner is a
  synthetic \`test-user-\` identity.
  """

  # Reason: the chat-photo backup scenarios drive the backup, codex-chat and port modules directly, which
  # the boundary would refuse.
  use Boundary, top_level?: true, check: [in: false, out: false]

  alias BnestApp.Backup
  alias BnestApp.Backup.Domain.Receipt
  alias BnestApp.Backup.Ports.ArtifactStore
  alias BnestApp.Backup.Ports.AttachmentArchive
  alias BnestApp.CodexChat
  alias BnestApp.CodexChat.Adapters.AttachmentFiles
  alias BnestApp.Test.InMemory.AttachmentArchive, as: InMemoryAttachmentArchive

  @owners ["test-user-photo-one", "test-user-photo-two"]
  @photo_bytes Base.decode64!(
                 "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
               )
  @retention_days 8

  @prepares [:two_chat_photos, :unreadable_chat_photo, :retention_photo_backups]
  @performs [:retain_backups]
  @outcomes [
    :backup_holds_chat_photos,
    :receipt_counts_chat_photos,
    :backup_kept_with_photos_incomplete,
    :receipt_says_photos_incomplete,
    :no_partial_folder,
    :dropped_photo_folder_removed,
    :retained_backups_hold_photos
  ]

  @doc "The Given states this module prepares."
  @spec prepares() :: term()
  def prepares, do: @prepares

  @doc "The When actions this module performs."
  @spec performs() :: term()
  def performs, do: @performs

  @doc "The Then checks this module answers."
  @spec outcomes() :: term()
  def outcomes, do: @outcomes

  # The unit layer reaches the backup through the Backup facade, not the scheduled task (an adapter the unit
  # layer may not name; the integration layer runs the real task). The result maps as the Scheduler records it:
  # a retryable failure is its category, and a success is the receipt the run records.
  @spec run_backup(map(), DateTime.t()) :: term()
  def run_backup(context, now) do
    location = context.backup_location

    case Backup.run(deadline: now, destination_directory: location.directory) do
      {:ok, artifact} -> Backup.record_receipt(context.backup_claim, location, now, artifact)
      {:error, {:retryable, category, _artifact}} -> {:error, category}
    end
  end

  # ---------------------------------------------------------------------------------------
  # Given
  # ---------------------------------------------------------------------------------------

  # Two live photos, one for each owner, for the backup to copy.
  @spec prepare(map(), atom(), [term()]) :: map()
  def prepare(context, :two_chat_photos, [_now]),
    do: Map.put(context, :chat_photos, Enum.map(@owners, &put_live_photo!/1))

  # One live photo the backup cannot read.
  def prepare(context, :unreadable_chat_photo, [_now]) do
    photo = put_live_photo!(hd(@owners))
    make_unreadable!(photo)
    Map.put(context, :chat_photos, [photo])
  end

  # One photo, and one run of the backup for each of the last eight WIB dates, each with its receipt.
  def prepare(context, :retention_photo_backups, [now]) do
    photo = put_live_photo!(hd(@owners))
    location = context.backup_location

    runs =
      for day <- 0..(@retention_days - 1) do
        at = DateTime.add(now, -day * 86_400, :second)
        run_id = "photos-retention-#{day}"
        claim = Map.put(context.backup_claim, :run_id, run_id)
        {:ok, artifact} = Backup.run(deadline: at, destination_directory: location.directory)
        {:ok, _receipt} = Backup.record_receipt(claim, location, at, artifact)
        {run_id, artifact}
      end

    Map.merge(context, %{chat_photos: [photo], photo_runs: runs})
  end

  # ---------------------------------------------------------------------------------------
  # When
  # ---------------------------------------------------------------------------------------

  # The retention the Scheduler runs after a backup: what the owned backups keep is read back below.
  @spec perform(map(), atom(), [term()]) :: map()
  def perform(context, :retain_backups, [_now]) do
    {:ok, kept} = Backup.retain_owned(context.backup_location.directory)
    Map.put(context, :kept_run_ids, kept)
  end

  # ---------------------------------------------------------------------------------------
  # Then
  # ---------------------------------------------------------------------------------------

  @spec outcome?(map(), atom(), [term()]) :: boolean()
  def outcome?(context, :backup_holds_chat_photos, []) do
    folder = Receipt.attachments_path(artifact_path(context))
    Enum.all?(context.chat_photos, &exists?(copy_path(folder, &1)))
  end

  def outcome?(context, :receipt_counts_chat_photos, [count]) do
    receipt = receipt(context)

    receipt["attachmentFiles"] == count and
      receipt["attachmentBytes"] == count * byte_size(@photo_bytes)
  end

  # The database backup is kept whole, and its receipt says the photos were not copied.
  def outcome?(context, :backup_kept_with_photos_incomplete, []) do
    match?({:ok, %{"attachmentsIncomplete" => _reason}}, context.backup_execution) and
      ArtifactStore.regular?(adapter_handle(:artifact_store), artifact_path(context))
  end

  def outcome?(context, :receipt_says_photos_incomplete, [reason]) do
    receipt = receipt(context)

    receipt["attachmentsIncomplete"] == reason and not Map.has_key?(receipt, "attachmentFiles")
  end

  # No photo folder the archive lists is left behind by a run whose photos were not copied.
  def outcome?(context, :no_partial_folder, []) do
    directory = context.backup_location.directory
    AttachmentArchive.photo_dirs(adapter_handle(:attachment_archive), directory) == []
  end

  def outcome?(context, :dropped_photo_folder_removed, []) do
    dropped =
      for {run_id, artifact} <- context.photo_runs,
          not MapSet.member?(context.kept_run_ids, run_id),
          do: artifact

    dropped != [] and Enum.all?(dropped, &(not dir?(Receipt.attachments_path(&1.path))))
  end

  def outcome?(context, :retained_backups_hold_photos, []) do
    [photo] = context.chat_photos

    kept =
      for {run_id, artifact} <- context.photo_runs,
          MapSet.member?(context.kept_run_ids, run_id),
          do: artifact

    kept != [] and
      Enum.all?(kept, &exists?(copy_path(Receipt.attachments_path(&1.path), photo)))
  end

  # ---------------------------------------------------------------------------------------
  # Fixtures and evidence
  # ---------------------------------------------------------------------------------------

  defp put_live_photo!(owner) do
    if in_memory?() do
      archive = InMemoryAttachmentArchive.new()
      folder = Path.join(InMemoryAttachmentArchive.live_root(), owner_hash(owner))
      id = Base.encode16(:crypto.strong_rand_bytes(16), case: :lower)
      path = Path.join(folder, id <> ".png")
      :ok = InMemoryAttachmentArchive.put_dir(archive, folder)
      :ok = InMemoryAttachmentArchive.put_file(archive, path, @photo_bytes)
      %{owner: owner, id: id, path: path}
    else
      {:ok, [photo]} = CodexChat.store_attachments(owner, [@photo_bytes])
      {:ok, path} = AttachmentFiles.path(owner, photo.id)
      %{owner: owner, id: photo.id, path: path}
    end
  end

  defp make_unreadable!(%{path: path}) do
    if in_memory?(),
      do: :ok = InMemoryAttachmentArchive.fail_read(InMemoryAttachmentArchive.new(), path),
      else: File.chmod!(path, 0o000)
  end

  # A copy of a photo in a backup's photo folder, under the owner's folder and named by its id.
  defp copy_path(folder, %{owner: owner, id: id}),
    do: Path.join([folder, owner_hash(owner), id <> ".png"])

  defp exists?(path) do
    if in_memory?(),
      do: InMemoryAttachmentArchive.exists?(InMemoryAttachmentArchive.new(), path),
      else: File.regular?(path)
  end

  defp dir?(path) do
    if in_memory?(),
      do: InMemoryAttachmentArchive.dir?(InMemoryAttachmentArchive.new(), path),
      else: File.dir?(path)
  end

  defp artifact_path(context),
    do: Path.join(context.backup_location.directory, receipt(context)["artifactBasename"])

  defp receipt(context) do
    {:ok, receipt} = context.backup_execution
    receipt
  end

  defp owner_hash(owner), do: :crypto.hash(:sha256, owner) |> Base.encode16(case: :lower)

  defp in_memory?,
    do:
      Application.fetch_env!(:bnest_app, BnestApp.Backup) |> Keyword.fetch!(:attachment_archive) ==
        InMemoryAttachmentArchive

  # The adapter the Backup facade serves for \`port\`, as the configuration names it.
  defp adapter_handle(port),
    do:
      Application.fetch_env!(:bnest_app, BnestApp.Backup)
      |> Keyword.fetch!(port)
      |> then(& &1.new())
end
