defmodule BnestApp.Storage.Adapters.SqliteMigration do
  @moduledoc """
  The flat-file migration's SQLite target: the `bnest_migration_runs` and
  `bnest_migration_items` ledger, the migrated `bnest_records` rows, and the preserved
  `bnest_recovery_sources`, plus the database's integrity and restore checks.
  `BnestApp.Storage.Migration` decides what to write.
  """

  @behaviour BnestApp.Storage.Ports.MigrationLedger

  import Ecto.Query

  alias BnestApp.SqliteRepo
  alias BnestApp.Storage.Adapters.SqliteRecordBackend

  @impl BnestApp.Storage.Ports.MigrationLedger
  def run_started?(migration_id) do
    query = from(r in "bnest_migration_runs", where: r.migration_id == ^migration_id)
    SqliteRepo.exists?(query)
  end

  @impl BnestApp.Storage.Ports.MigrationLedger
  def start_run!(run) do
    _inserted_runs = SqliteRepo.insert_all("bnest_migration_runs", [run])
    :ok
  end

  @impl BnestApp.Storage.Ports.MigrationLedger
  def update_run!(migration_id, state, fingerprint) do
    query = from(r in "bnest_migration_runs", where: r.migration_id == ^migration_id)
    SqliteRepo.update_all(query, set: [state: state, source_fingerprint: fingerprint])

    :ok
  end

  @impl BnestApp.Storage.Ports.MigrationLedger
  def mark_verified!(migration_id, verified_at) do
    query = from(r in "bnest_migration_runs", where: r.migration_id == ^migration_id)
    SqliteRepo.update_all(query, set: [state: "verified", verified_at: verified_at])

    :ok
  end

  @impl BnestApp.Storage.Ports.MigrationLedger
  def item(migration_id, relative_path) do
    query =
      from(i in "bnest_migration_items",
        where: i.migration_id == ^migration_id and i.source_relative_path == ^relative_path,
        select: %{outcome: i.outcome, source_sha256: i.source_sha256}
      )

    SqliteRepo.one(query)
  end

  @impl BnestApp.Storage.Ports.MigrationLedger
  def put_item!(item) do
    _inserted_items =
      SqliteRepo.insert_all("bnest_migration_items", [item],
        on_conflict: {:replace, [:source_sha256, :target_sha256, :outcome, :error_category]},
        conflict_target: [:migration_id, :source_relative_path]
      )

    :ok
  end

  @impl BnestApp.Storage.Ports.MigrationLedger
  def blocked? do
    query =
      from(i in "bnest_migration_items", where: i.outcome in ["invalid", "changed", "failed"])

    SqliteRepo.exists?(query)
  end

  @impl BnestApp.Storage.Ports.MigrationLedger
  def put_record!(classification, record, target_sha256, now) do
    _inserted_records =
      SqliteRepo.insert_all(
        "bnest_records",
        [
          %{
            record_type: classification.record_type,
            record_key: classification.record_key,
            owner_id: classification.owner_id,
            schema_version: record["schemaVersion"],
            revision: record["revision"],
            payload_json: Jason.encode!(record),
            payload_sha256: target_sha256,
            inserted_at: now,
            updated_at: now
          }
        ],
        on_conflict:
          {:replace,
           [:owner_id, :schema_version, :revision, :payload_json, :payload_sha256, :updated_at]},
        conflict_target: [:record_type, :record_key]
      )

    :ok
  end

  @impl BnestApp.Storage.Ports.MigrationLedger
  def read_record(type, identity) do
    backend = SqliteRecordBackend.new(SqliteRepo)
    SqliteRecordBackend.read(backend, type, identity)
  end

  @impl BnestApp.Storage.Ports.MigrationLedger
  def put_recovery_source!(recovery_source) do
    _inserted_sources =
      SqliteRepo.insert_all("bnest_recovery_sources", [recovery_source],
        on_conflict: :nothing,
        conflict_target: [:owner_kind, :owner_key, :import_id]
      )

    :ok
  end

  @impl BnestApp.Storage.Ports.MigrationLedger
  def recovery_source(owner_kind, owner_key, import_id) do
    case SqliteRepo.query!(
           "SELECT payload_blob, payload_sha256, byte_size FROM bnest_recovery_sources WHERE owner_kind = ? AND owner_key = ? AND import_id = ?",
           [owner_kind, owner_key, import_id]
         ).rows do
      [[payload, payload_sha256, byte_size]] ->
        %{payload: payload, payload_sha256: payload_sha256, byte_size: byte_size}

      _absent ->
        nil
    end
  end

  @spec integrity_ok?(module()) :: boolean()
  def integrity_ok?(repo \\ SqliteRepo) do
    case repo.query("PRAGMA quick_check") do
      {:ok, %{rows: [["ok"]]}} -> true
      _other -> false
    end
  end

  @spec restore_rehearsal(String.t(), module()) :: boolean()
  def restore_rehearsal(destination_path, repo \\ SqliteRepo) do
    _stale_removed = File.rm(destination_path)
    {:ok, _result} = repo.query("VACUUM INTO ?", [destination_path])
    ok = File.exists?(destination_path)
    _rehearsal_removed = File.rm(destination_path)
    ok
  end
end
