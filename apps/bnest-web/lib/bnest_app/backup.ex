defmodule BnestApp.Backup do
  @moduledoc """
  The Backup bounded context: verified backups of the production SQLite database to an
  owned destination, their retention, and restore into an isolated root.

  This module is the context's application-service facade. The admin schedules page reads
  and saves the destination through it, and the Scheduler's backup task
  (`BnestApp.Backup.Adapters.ScheduledBackupTask`) runs each claimed backup through it, so
  the task runs no SQL of its own (`family_chat_operations.feature`'s "the handler
  delegates to the public 'BnestApp.Backup' service without direct SQL"). This module knows
  nothing about Scheduler claims or leases beyond the receipt it records for one.

  One backup run measures the destination's capacity, snapshots the live database on a
  connection of its own with a cooperative timeout, proves the copy independently, and only
  then promotes it. Every effect goes through a port in `BnestApp.Backup.Ports`, whose
  adapters come from `config :bnest_app, BnestApp.Backup` (`:config_store`,
  `:artifact_store`, `:database_snapshot`, `:capacity_probe`, `:ignore_check`, `:attachment_archive`); the rules
  are the pure `BnestApp.Backup.Domain`.
  """

  use Boundary,
    top_level?: true,
    type: :strict,
    deps: [Jason, BnestApp.Clock, BnestApp.Entropy],
    exports: [{Domain, []}, {Ports, []}]

  alias BnestApp.Backup.Domain.CapacityPolicy
  alias BnestApp.Backup.Domain.Location
  alias BnestApp.Backup.Domain.Receipt
  alias BnestApp.Backup.Domain.Reconciliation
  alias BnestApp.Backup.Domain.RestoreEvidence
  alias BnestApp.Backup.Domain.Retention
  alias BnestApp.Backup.Ports.ArtifactStore
  alias BnestApp.Backup.Ports.AttachmentArchive
  alias BnestApp.Backup.Ports.CapacityProbe
  alias BnestApp.Backup.Ports.ConfigStore
  alias BnestApp.Backup.Ports.DatabaseSnapshot
  alias BnestApp.Backup.Ports.IgnoreCheck

  @default_timeout_ms 1_800_000

  @type location :: %{directory: String.t(), destination_id: String.t()}

  @type artifact :: %{
          required(:path) => String.t(),
          required(:basename) => String.t(),
          required(:sha256) => String.t(),
          required(:bytes) => non_neg_integer(),
          required(:quick_check) => String.t(),
          required(:schema_versions) => [integer()],
          required(:logical_proof_sha256) => String.t(),
          required(:source_generation) => String.t() | nil,
          optional(:attachment_files) => non_neg_integer(),
          optional(:attachment_bytes) => non_neg_integer(),
          optional(:attachment_incomplete) => :io_failed | :timeout
        }

  @doc """
  The configured adapter for a Backup port: `:config_store`, `:artifact_store`,
  `:database_snapshot`, `:capacity_probe` or `:ignore_check`.
  """
  @spec adapter(atom()) :: module()
  def adapter(port) do
    :bnest_app
    |> Application.fetch_env!(__MODULE__)
    |> Keyword.fetch!(port)
  end

  @doc """
  The destination backups go to: the saved override, or else the repository's ignored
  `data/backup`. It is validated, created when missing and marked as owned, so its
  destination ID stays the same across calls.
  """
  @spec destination() :: {:ok, location()} | {:error, atom()}
  def destination do
    with {:ok, directory} <- configured_directory() do
      ensure(directory, BnestApp.Clock.utc_now())
    end
  end

  @doc """
  The destination as `destination/0` names it, read and never prepared: the same
  configuration and checks, then the marker the directory already holds. It creates no
  directory, writes no marker and changes no mode, so a missing directory or marker is
  `{:error, :absent}` and an unreadable marker `{:error, :invalid_marker}`.
  """
  @spec read_destination() :: {:ok, location()} | {:error, atom()}
  def read_destination do
    with {:ok, directory} <- configured_directory(),
         {:ok, directory} <- validate(directory, config_store()),
         {:ok, marker} <- read_marker(artifact_store(), directory) do
      {:ok, %{directory: directory, destination_id: marker["destinationId"]}}
    end
  end

  @doc """
  Saves `directory` as the destination override once it is validated, created and marked
  as owned, and returns the destination.
  """
  @spec save_destination(Path.t()) :: {:ok, location()} | {:error, atom()}
  def save_destination(directory) do
    now = BnestApp.Clock.utc_now()

    with {:ok, location} <- ensure(directory, now),
         :ok <- ConfigStore.write(config_store(), Location.config_document(location.directory)) do
      {:ok, location}
    end
  end

  @doc "The repository's default destination, used when no override is saved."
  @spec default_directory() :: String.t()
  def default_directory do
    config_store()
    |> ConfigStore.repository_root()
    |> Location.default_directory()
  end

  @doc "Validates `directory` as a destination without creating or saving anything."
  @spec validate_destination(Path.t()) :: {:ok, String.t()} | {:error, atom()}
  def validate_destination(directory), do: validate(directory, config_store())

  @doc """
  Runs one full backup into the configured destination, or into
  `opts[:destination_directory]`, a destination already resolved.

  Options:
    * `:deadline` -- the `DateTime` to treat as "now" for the artifact's
      timestamp-derived basename. Defaults to `DateTime.utc_now/0`; production
      callers never need to pass this.
    * `:destination_directory` -- a destination the caller already resolved.
    * `:before_promote` -- run right before the proved candidate is promoted; an
      `{:error, category}` discards it as a retryable failure of that category.
  """
  @spec run(keyword()) ::
          {:ok, map()} | {:error, {:retryable, atom(), artifact() | nil}} | {:error, atom()}
  def run(opts \\ []) do
    now = Keyword.get(opts, :deadline, BnestApp.Clock.utc_now())
    started_at = BnestApp.Clock.monotonic_ms()

    :telemetry.execute(
      [:bnest_app, :backup, :start],
      %{system_time: BnestApp.Clock.system_time()},
      %{}
    )

    result =
      with {:ok, directory} <- resolve_directory(opts),
           {:ok, photo_plan} <- check_capacity(directory) do
        create_backup(directory, now, opts, photo_plan)
      end

    :telemetry.execute(
      [:bnest_app, :backup, :stop],
      %{duration_ms: BnestApp.Clock.monotonic_ms() - started_at},
      %{outcome: outcome_tag(result)}
    )

    result
  end

  @doc """
  Writes the receipt of `claim`'s run beside its verified `artifact` in `location`, and
  returns it.
  """
  @spec record_receipt(map(), location(), DateTime.t(), artifact()) :: {:ok, map()}
  def record_receipt(claim, location, %DateTime{} = now, artifact) do
    receipt = Receipt.build(claim, location, now, artifact)
    :ok = ArtifactStore.write_receipt(artifact_store(), Receipt.path(artifact.path), receipt)
    {:ok, receipt}
  end

  @doc """
  The receipts `directory` owns, newest first: valid receipts of its marked destination
  whose artifact is present and unchanged.
  """
  @spec owned_receipts(String.t()) :: [map()]
  def owned_receipts(directory) do
    artifacts = artifact_store()

    case read_marker(artifacts, directory) do
      {:ok, marker} ->
        artifacts
        |> ArtifactStore.receipts(directory)
        |> Enum.filter(&owned?(artifacts, &1, directory, marker["destinationId"]))
        |> Retention.newest_first()

      {:error, _reason} ->
        []
    end
  end

  @doc """
  Removes every owned pair in `directory` that retention does not keep, and returns the
  run IDs of those it keeps. Unknown files are never touched.
  """
  @spec retain_owned(String.t(), String.t() | nil) :: {:ok, MapSet.t(String.t())}
  def retain_owned(directory, in_flight_run_id \\ nil) do
    artifacts = artifact_store()
    photos = attachment_archive()
    receipts = owned_receipts(directory)
    kept = Retention.retained_run_ids(receipts)

    Enum.each(receipts, fn receipt ->
      unless MapSet.member?(kept, receipt["runId"]) do
        artifact_path = Path.join(directory, receipt["artifactBasename"])
        :ok = ArtifactStore.remove(artifacts, artifact_path)
        :ok = ArtifactStore.remove(artifacts, Receipt.path(artifact_path))

        # A photo hard-linked into a retained backup keeps its bytes there, so removing this link is safe.
        _refused =
          AttachmentArchive.remove(photos, Receipt.attachments_path(artifact_path), directory)
      end
    end)

    owned = MapSet.new(receipts, &Path.basename(Receipt.attachments_path(&1["artifactBasename"])))
    _swept = sweep_photo_folders(artifacts, photos, directory, owned, in_flight_run_id)

    {:ok, kept}
  end

  # A photo folder that no owned receipt names is not garbage by that alone: a backup whose marker or receipt
  # is unreadable keeps its artifact and receipt beside its folder, and its photos go with them. So a final
  # folder is removed only when neither its artifact nor its receipt is in the directory, and a partial folder
  # is removed unless it belongs to the in-flight run.
  defp sweep_photo_folders(artifacts, photos, directory, owned, in_flight_run_id) do
    for name <- AttachmentArchive.photo_dirs(photos, directory),
        not MapSet.member?(owned, name),
        sweepable?(artifacts, directory, name, in_flight_run_id) do
      _refused = AttachmentArchive.remove(photos, Path.join(directory, name), directory)
    end
  end

  defp sweepable?(artifacts, directory, name, in_flight_run_id) do
    if String.ends_with?(name, ".partial") do
      not in_flight?(name, in_flight_run_id)
    else
      artifact = Path.join(directory, String.replace_suffix(name, ".attachments", ".sqlite3"))

      not ArtifactStore.exists?(artifacts, artifact) and
        not ArtifactStore.exists?(artifacts, Receipt.path(artifact))
    end
  end

  defp in_flight?(name, run_id) when is_binary(run_id),
    do: String.ends_with?(name, "-#{run_id}.attachments.partial")

  defp in_flight?(_name, _run_id), do: false

  @doc """
  Checks the verified ledger `runs` (see `BnestApp.Backup.Domain.Reconciliation`) against the
  artifacts `directory` holds, and returns each run's outcome, oldest first: `:present`,
  `:missing`, `:changed`, or `:not_expected` when retention would legitimately have removed
  it. The runs are data, so this context knows nothing of the Scheduler that recorded them.

  Read-only: it asks only whether an expected run's artifact is a regular file and, when it
  is, for its digest and size; it writes and removes nothing, and it reads no file the ledger
  does not list. A read the artifact store cannot make raises, so the caller decides how an
  unreadable destination is reported. `directory` must be an absolute path.
  """
  @spec reconcile(term(), [Reconciliation.run()]) ::
          {:ok, [Reconciliation.result()]} | {:error, :not_absolute | :invalid_directory}
  def reconcile(directory, runs) when is_list(runs) do
    with {:ok, directory} <- Location.absolute(directory) do
      observed = observe(artifact_store(), directory, Reconciliation.expected(runs))
      {:ok, Reconciliation.classify(runs, observed)}
    end
  end

  @doc """
  Restores an artifact (as returned in `run/1`'s success map) into a fresh,
  function-owned, ownership-marked temporary root -- never the caller's
  choice of path, so restore can never target (or be mistaken for) a live
  database. Returns redacted `evidence` (structural counts/ids/states only,
  never a message body or push credential) proving the room, ordered
  messages, subscription structure, and delivery states are all readable
  back out of the restored copy.

  A copy that fails `PRAGMA quick_check`, or whose size is not a whole number of pages
  matching its header, is refused with `{:error, :restore_failed}` before any of its rows
  is read.
  """
  @spec restore(map()) :: {:ok, map()} | {:error, :restore_failed | :photos_unreadable | atom()}
  def restore(%{path: artifact_path}) when is_binary(artifact_path) do
    with {:ok, photos} <- inspect_photos(artifact_path),
         {:ok, facts} <- DatabaseSnapshot.restore(database_snapshot(), artifact_path) do
      facts = Map.put(facts, :photos, photos)

      evidence =
        facts
        |> RestoreEvidence.document()
        |> Jason.encode!()

      {:ok, %{evidence: evidence}}
    end
  end

  def restore(_invalid_artifact), do: {:error, :invalid_artifact}

  @doc """
  The artifact a restore may act on, from what an operator typed: `argument` must be the bare
  name of a regular file directly inside `directory`, and the result names it as
  `restore/1` takes it. Anything else is `{:error, :refused}`: a path of any kind, a name that
  climbs (`..`) or stays (`.`, empty), a file the directory does not hold, a directory, and a
  symbolic link, which a test for a regular file alone would follow out of the destination.
  `directory` must be a destination already resolved (`read_destination/0`).
  """
  @spec restore_target(String.t(), String.t()) :: {:ok, %{path: String.t()}} | {:error, :refused}
  def restore_target(directory, argument) when is_binary(directory) do
    with true <- bare_name?(argument),
         path = Path.join(directory, argument),
         artifacts = artifact_store(),
         false <- ArtifactStore.symlink_in_path?(artifacts, path),
         true <- ArtifactStore.regular?(artifacts, path) do
      {:ok, %{path: path}}
    else
      _refused -> {:error, :refused}
    end
  end

  @doc """
  The restore roots the operating system's temporary directory holds now, in order. A restore
  creates one and removes it; a root present after a restore that was absent before it is one
  the restore failed to remove.
  """
  @spec restore_roots() :: [String.t()]
  def restore_roots, do: DatabaseSnapshot.restore_roots(database_snapshot())

  # `:destination_directory`, when given, is already a validated/created
  # directory (`ScheduledBackupTask`'s own `destination/0` result) --
  # resolving it again here would be redundant.
  defp resolve_directory(opts) do
    case Keyword.get(opts, :destination_directory) do
      nil ->
        case destination() do
          {:ok, location} -> {:ok, location.directory}
          {:error, reason} -> {:error, reason}
        end

      directory ->
        {:ok, directory}
    end
  end

  # The database must fit, or the run is refused. The photos are budgeted after it: a photo shortfall, or photos that
  # cannot be measured, leave the database backup whole and mark the photos incomplete instead of refusing the run.
  # The plan is `:stage` or `{:incomplete, reason}`.
  defp check_capacity(directory) do
    with {:ok, measurement} <- CapacityProbe.measure(capacity_probe(), directory),
         true <- CapacityPolicy.sufficient?(measurement) do
      {:ok, photo_plan(directory, measurement)}
    else
      _insufficient_or_unmeasurable -> {:error, {:retryable, :insufficient_capacity, nil}}
    end
  end

  defp photo_plan(directory, measurement) do
    case measure_photos(directory) do
      {:ok, photos} ->
        sufficient? =
          measurement
          |> Map.put(:attachment_bytes, photos.bytes)
          |> CapacityPolicy.sufficient?()

        if sufficient?,
          do: :stage,
          else: {:incomplete, :io_failed}

      {:error, :photos_unmeasurable} ->
        {:incomplete, :io_failed}
    end
  end

  defp measure_photos(directory) do
    case AttachmentArchive.measure(attachment_archive(), previous_photos(directory)) do
      {:ok, counts} -> {:ok, counts}
      {:error, :unmeasurable} -> {:error, :photos_unmeasurable}
    end
  end

  defp create_backup(directory, now, opts, photo_plan) do
    artifacts = artifact_store()
    snapshot = database_snapshot()
    timestamp = Calendar.strftime(now, "%Y%m%dT%H%M%SZ")
    run_id = BnestApp.Entropy.url_token(15)
    artifact_basename = "bnest-prod-#{timestamp}-#{run_id}.sqlite3"
    artifact_path = Path.join(directory, artifact_basename)
    partial_path = artifact_path <> ".partial"
    :ok = ArtifactStore.remove(artifacts, partial_path)

    before_promote = Keyword.get(opts, :before_promote, fn -> :ok end)

    case DatabaseSnapshot.vacuum_into(snapshot, partial_path, timeout_ms()) do
      :ok ->
        candidate = %{
          directory: directory,
          partial_path: partial_path,
          path: artifact_path,
          basename: artifact_basename,
          photos: stage_photos(directory, artifact_path, photo_plan)
        }

        finalize_artifact(artifacts, snapshot, candidate, before_promote)

      {:error, category} ->
        :ok = ArtifactStore.remove(artifacts, partial_path)
        {:error, {:retryable, category, nil}}
    end
  end

  # The chat photos are staged right after the snapshot and before its proof, so a photo that cannot be copied fails
  # the run before anything is promoted. A stale partial folder from an earlier run is removed first.
  # A photo step that cannot finish does not fail the database backup. Its partial folder is removed, and the photos
  # are recorded as incomplete with the closed reason. The next run stages them again.
  defp stage_photos(_directory, _artifact_path, {:incomplete, reason}), do: %{incomplete: reason}

  defp stage_photos(directory, artifact_path, :stage) do
    archive = attachment_archive()
    final = Receipt.attachments_path(artifact_path)
    partial = final <> ".partial"
    _stale = AttachmentArchive.remove(archive, partial, directory)
    deadline = BnestApp.Clock.monotonic_ms() + timeout_ms()

    with {:ok, counts} <-
           AttachmentArchive.stage(archive, partial, previous_photos(directory), deadline),
         :ok <- sync_photos(archive, partial, directory) do
      %{partial: partial, path: final, counts: counts}
    else
      {:error, reason} -> %{incomplete: reason}
    end
  end

  # The staged folder is flushed before it is promoted, so a receipt never names photos that are not on disk.
  defp sync_photos(archive, partial, directory) do
    case AttachmentArchive.sync(archive, partial) do
      :ok ->
        :ok

      {:error, reason} ->
        _removed = AttachmentArchive.remove(archive, partial, directory)
        {:error, reason}
    end
  end

  # The newest backup that holds a photo folder, which a new backup hard-links its photos from. The check is cheap by
  # design: the receipt's strict shape, its artifact's size and the folder's own counts. No digest is computed, so a
  # run does not read every retained artifact.
  defp previous_photos(directory) do
    artifacts = artifact_store()

    case read_marker(artifacts, directory) do
      {:ok, marker} ->
        artifacts
        |> ArtifactStore.receipts(directory)
        |> Enum.filter(&Receipt.valid?(&1, marker["destinationId"]))
        |> Retention.newest_first()
        |> Enum.find_value(&previous_folder(artifacts, directory, &1))

      {:error, _reason} ->
        nil
    end
  end

  defp previous_folder(artifacts, directory, receipt) do
    artifact = Path.join(directory, receipt["artifactBasename"])
    folder = Receipt.attachments_path(artifact)

    with true <- ArtifactStore.regular?(artifacts, artifact),
         true <- ArtifactStore.size(artifacts, artifact) == receipt["artifactBytes"],
         {:ok, _counts} <- AttachmentArchive.inspect_dir(attachment_archive(), folder) do
      folder
    else
      _missing_or_changed -> nil
    end
  end

  defp discard_photos(%{directory: directory, photos: %{partial: partial}}) do
    _removed = AttachmentArchive.remove(attachment_archive(), partial, directory)
    :ok
  end

  defp discard_photos(_candidate), do: :ok

  defp promote_photos(%{partial: partial, path: path}),
    do: AttachmentArchive.promote(attachment_archive(), partial, path)

  defp promote_photos(%{incomplete: _reason}), do: :ok

  defp photo_fields(%{counts: counts}),
    do: %{attachment_files: counts.files, attachment_bytes: counts.bytes}

  defp photo_fields(%{incomplete: reason}), do: %{attachment_incomplete: reason}

  defp finalize_artifact(artifacts, snapshot, candidate, before_promote) do
    :ok = ArtifactStore.restrict(artifacts, candidate.partial_path)

    case DatabaseSnapshot.prove(snapshot, candidate.partial_path) do
      {:ok, proof} ->
        :ok = ArtifactStore.sync(artifacts, candidate.partial_path)
        promote(artifacts, snapshot, candidate, proof, before_promote)

      {:error, :corrupt} ->
        :ok = ArtifactStore.remove(artifacts, candidate.partial_path)
        :ok = discard_photos(candidate)
        # `integrity_failed`: tech-doc 009's documented category name for this case, from its
        # closed, safe retryable-category vocabulary ("insufficient_capacity, busy, timeout,
        # cancelled, integrity_failed, stale_claim, or io_failed").
        {:error, {:retryable, :integrity_failed, nil}}
    end
  end

  # `before_promote` runs as late as possible -- right before the rename
  # that makes this artifact the canonical, retained one -- to keep the
  # race window between "are we still the owner of this run" and "commit
  # the result" as small as possible. The Scheduler's backup task uses this
  # to re-check its claim's lease without this module ever needing to know
  # what a Scheduler claim is.
  defp promote(artifacts, snapshot, candidate, proof, before_promote) do
    case before_promote.() do
      :ok ->
        # The photo folder is promoted first, so a receipt never names a folder that is not there.
        :ok = promote_photos(candidate.photos)
        :ok = ArtifactStore.promote(artifacts, candidate.partial_path, candidate.path)

        {:ok,
         Map.merge(
           %{
             path: candidate.path,
             basename: candidate.basename,
             sha256: ArtifactStore.digest(artifacts, candidate.path),
             bytes: ArtifactStore.size(artifacts, candidate.path),
             quick_check: "ok",
             schema_versions: proof.schema_versions,
             logical_proof_sha256: proof.logical_sha256,
             source_generation: DatabaseSnapshot.source_generation(snapshot)
           },
           photo_fields(candidate.photos)
         )}

      {:error, reason} ->
        :ok = ArtifactStore.remove(artifacts, candidate.partial_path)
        :ok = discard_photos(candidate)
        {:error, {:retryable, reason, nil}}
    end
  end

  # The destination checks run in this order, each only after the one before passed, so a
  # refusal always names the first rule a directory breaks.
  defp validate(directory, config) do
    with {:ok, expanded} <- Location.absolute(directory),
         :ok <- reject_symlink(expanded),
         :ok <-
           Location.outside_source(expanded, DatabaseSnapshot.source_path(database_snapshot())),
         :ok <- Location.outside_config(expanded, ConfigStore.config_path(config)),
         repository_root = ConfigStore.repository_root(config),
         :ok <- Location.repository_placement(expanded, repository_root),
         :ok <- require_ignored_default(expanded, repository_root) do
      {:ok, expanded}
    end
  end

  defp reject_symlink(directory) do
    if ArtifactStore.symlink_in_path?(artifact_store(), directory),
      do: {:error, :symlink},
      else: :ok
  end

  defp require_ignored_default(directory, repository_root) do
    cond do
      not Location.default?(directory, repository_root) ->
        :ok

      IgnoreCheck.ignored?(ignore_check(), repository_root, Location.default_relative_path()) ->
        :ok

      true ->
        {:error, :default_not_ignored}
    end
  end

  # The directory the configuration names, or else the repository's default, before any check.
  defp configured_directory do
    config = config_store()

    case ConfigStore.read(config) do
      {:ok, document} ->
        Location.configured_directory(document)

      {:error, :absent} ->
        directory =
          config
          |> ConfigStore.repository_root()
          |> Location.default_directory()

        {:ok, directory}

      {:error, reason} ->
        {:error, reason}
    end
  end

  defp ensure(directory, %DateTime{} = now) do
    artifacts = artifact_store()

    with {:ok, directory} <- validate(directory, config_store()),
         :ok <- ArtifactStore.prepare_directory(artifacts, directory),
         {:ok, marker} <- read_or_create_marker(artifacts, directory, now) do
      {:ok, %{directory: directory, destination_id: marker["destinationId"]}}
    end
  end

  defp read_or_create_marker(artifacts, directory, now) do
    case read_marker(artifacts, directory) do
      {:ok, marker} ->
        {:ok, marker}

      {:error, :absent} ->
        marker_id = random_id(16)
        marker = Location.new_marker(marker_id, now)
        :ok = ArtifactStore.write_marker(artifacts, directory, marker)
        {:ok, marker}

      {:error, reason} ->
        {:error, reason}
    end
  end

  defp read_marker(artifacts, directory) do
    with {:ok, marker} <- ArtifactStore.read_marker(artifacts, directory),
         true <- Location.valid_marker?(marker) do
      {:ok, marker}
    else
      {:error, :absent} -> {:error, :absent}
      _invalid -> {:error, :invalid_marker}
    end
  end

  # What `directory` holds of each run's artifact: its digest and size, for the runs whose
  # artifact exists, so a missing file is never digested.
  defp observe(artifacts, directory, runs) do
    for run <- runs,
        path = Path.join(directory, run.artifact_basename),
        ArtifactStore.regular?(artifacts, path),
        into: %{} do
      {run.artifact_basename,
       %{
         sha256: ArtifactStore.digest(artifacts, path),
         bytes: ArtifactStore.size(artifacts, path)
       }}
    end
  end

  defp bare_name?(argument) when is_binary(argument),
    do: argument not in ["", ".", ".."] and Path.basename(argument) == argument

  defp bare_name?(_argument), do: false

  defp owned?(artifacts, receipt, directory, destination_id) do
    with true <- Receipt.valid?(receipt, destination_id),
         artifact_path = Path.join(directory, receipt["artifactBasename"]),
         true <- ArtifactStore.regular?(artifacts, artifact_path) do
      ArtifactStore.digest(artifacts, artifact_path) == receipt["artifactSha256"]
    end
  end

  defp timeout_ms, do: Application.get_env(:bnest_app, :backup_timeout_ms, @default_timeout_ms)

  # What a restore reads of the backup's photo folder, and writes nothing. A backup that receipts photo counts must have
  # a folder as staged with those counts; a backup written before photos were backed up has neither, and reads as nil.
  # The restore's photo check. A receipt that flags incomplete photos has no folder, which is expected; a folder that
  # is there beside it, or a folder that disagrees with the receipt's counts, is not.
  defp inspect_photos(artifact_path) do
    expected = receipt_photos(artifact_path)

    case AttachmentArchive.inspect_dir(
           attachment_archive(),
           Receipt.attachments_path(artifact_path)
         ) do
      {:error, :absent} when expected == nil -> {:ok, nil}
      {:error, :absent} when is_tuple(expected) -> {:ok, %{incomplete: elem(expected, 1)}}
      {:error, _absent_or_invalid} -> {:error, :photos_unreadable}
      {:ok, counts} when expected == nil or counts == expected -> {:ok, counts}
      {:ok, _disagreeing_counts} -> {:error, :photos_unreadable}
    end
  end

  defp receipt_photos(artifact_path) do
    basename = Path.basename(artifact_path)
    receipts = ArtifactStore.receipts(artifact_store(), Path.dirname(artifact_path))

    case Enum.find(receipts, &(&1["artifactBasename"] == basename)) do
      %{"attachmentFiles" => files, "attachmentBytes" => bytes} -> %{files: files, bytes: bytes}
      %{"attachmentsIncomplete" => reason} -> {:incomplete, reason}
      _legacy_or_missing -> nil
    end
  end

  defp outcome_tag({:ok, _artifact}), do: :ok
  defp outcome_tag({:error, {:retryable, category, _artifact}}), do: category
  defp outcome_tag({:error, category}), do: category

  defp random_id(bytes), do: BnestApp.Entropy.url_token(bytes)

  defp config_store, do: adapter(:config_store).new()
  defp artifact_store, do: adapter(:artifact_store).new()
  defp database_snapshot, do: adapter(:database_snapshot).new()
  defp attachment_archive, do: adapter(:attachment_archive).new()
  defp capacity_probe, do: adapter(:capacity_probe).new()
  defp ignore_check, do: adapter(:ignore_check).new()
end
