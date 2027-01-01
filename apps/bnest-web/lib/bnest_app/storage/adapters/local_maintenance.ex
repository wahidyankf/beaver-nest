defmodule BnestApp.Storage.Adapters.LocalMaintenance do
  @moduledoc """
  The storage maintenance procedures on this host's flat files and SQLite database. Each one
  delegates to the adapter that owns its effects.
  """

  @behaviour BnestApp.Storage.Ports.Maintenance

  alias BnestApp.SqliteRepo
  alias BnestApp.Storage.Adapters.FlatRetirement
  alias BnestApp.Storage.Adapters.SchemaAudit
  alias BnestApp.Storage.Adapters.ScratchCopy
  alias BnestApp.Storage.Adapters.SqliteCoordinator
  alias BnestApp.Storage.Adapters.SqliteMigration
  alias BnestApp.Storage.Adapters.SqliteRelocation
  alias BnestApp.Storage.Adapters.TestDataCleanup

  # A fresh database has no migration tables yet, and an unreachable one cannot have started a
  # migration, so both read as "not started".
  @impl BnestApp.Storage.Ports.Maintenance
  def migration_started? do
    SqliteCoordinator.ensure_started!()

    outcome =
      SqliteRepo.query("SELECT 1 FROM sqlite_master WHERE name = 'bnest_migration_runs'")

    case outcome do
      {:ok, %{rows: [[1]]}} ->
        match?(
          {:ok, %{rows: [_row]}},
          SqliteRepo.query("SELECT 1 FROM bnest_migration_runs LIMIT 1")
        )

      _missing_table ->
        false
    end
  rescue
    _error -> false
  end

  @impl BnestApp.Storage.Ports.Maintenance
  def integrity_ok?, do: SqliteMigration.integrity_ok?()

  @impl BnestApp.Storage.Ports.Maintenance
  def restore_rehearsal_ok? do
    destination =
      Path.join(
        System.tmp_dir!(),
        "bnest-storage-restore-rehearsal-#{System.unique_integer([:positive])}.sqlite3"
      )

    SqliteMigration.restore_rehearsal(destination)
  end

  @impl BnestApp.Storage.Ports.Maintenance
  def relocate(directory), do: SqliteRelocation.run(directory)

  @impl BnestApp.Storage.Ports.Maintenance
  def retire(flat_root, generation, true), do: FlatRetirement.verify(flat_root, generation)
  def retire(flat_root, generation, false), do: FlatRetirement.run(flat_root, generation)

  @impl BnestApp.Storage.Ports.Maintenance
  def purge_test_data(generation, true), do: TestDataCleanup.verify(generation)
  def purge_test_data(generation, false), do: TestDataCleanup.run(generation)

  @impl BnestApp.Storage.Ports.Maintenance
  def audit_schema(root), do: SchemaAudit.audit_root(root)

  @impl BnestApp.Storage.Ports.Maintenance
  def open_database_copy(source), do: ScratchCopy.open(source)

  @impl BnestApp.Storage.Ports.Maintenance
  def close_database_copy(copy), do: ScratchCopy.close(copy)
end
