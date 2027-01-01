defmodule BnestApp.Release.Migrations.PersistentSchedules do
  @moduledoc false

  alias BnestApp.Scheduler.Domain.Policy
  alias BnestApp.SqliteRepo
  alias BnestApp.Storage

  @version 20_260_830_000_000
  @schedule_key "prod-sqlite-backup-daily"
  @required_objects ~w(
    bnest_schedules
    bnest_schedule_runs
    bnest_schedules_due_idx
    bnest_schedules_context_idx
    bnest_schedules_expiry_idx
    bnest_schedule_runs_retry_idx
  )

  @spec apply_and_verify!(DateTime.t()) :: :ok
  def apply_and_verify!(%DateTime{} = now) do
    with_repository(fn ->
      Storage.with_exclusive_lock(fn ->
        _applied_versions = Ecto.Migrator.run(SqliteRepo, migrations_path(), :up, all: true)
        reconcile_seed!(now)
        verify!()
      end)
    end)
  end

  @spec rollback!() :: no_return() | :ok | :already_down
  def rollback! do
    # Targets this module's own migration version directly
    # (`Ecto.Migrator.down/3`), rather than `:down, step: 1` (reverse
    # whichever migration is currently newest). The shared
    # `priv/sqlite_repo/migrations` directory now also holds later features'
    # migrations (e.g. family chat) — `step: 1` would silently reverse
    # *those* instead once they are the newest applied, never reaching this
    # migration's own "refuses to reverse once schedule records exist" guard.
    with_repository(fn ->
      Ecto.Migrator.down(
        SqliteRepo,
        @version,
        BnestApp.SqliteRepo.Migrations.AddPersistentSchedules
      )
    end)
  end

  defp with_repository(operation) do
    ensure_database_apps_started!()
    standalone? = not application_started?(:bnest_app)
    started_here? = is_nil(Process.whereis(SqliteRepo))
    if started_here?, do: Storage.ensure_started!()

    try do
      operation.()
    after
      if standalone? and started_here?, do: Storage.stop()
    end
  end

  defp application_started?(application) do
    Enum.any?(Application.started_applications(), fn {started, _description, _version} ->
      started == application
    end)
  end

  defp ensure_database_apps_started! do
    Enum.each([:ecto_sql, :exqlite], fn application ->
      case Application.ensure_all_started(application) do
        {:ok, _started} ->
          :ok

        {:error, {_failed_application, reason}} ->
          raise "could not start #{application} for persistent schedules migration: #{inspect(reason)}"
      end
    end)
  end

  defp reconcile_seed!(now) do
    timestamp = iso8601(now)

    next_run_at =
      "19:00"
      |> Policy.latest_slot(now)
      |> iso8601()

    _seed_rows =
      SqliteRepo.query!(
        """
        INSERT OR IGNORE INTO bnest_schedules (
          schedule_key, handler_key, schedule_context, cadence, daily_at_utc, enabled,
          expiration_kind, expires_at, max_occurrences, claimed_occurrences, expired_at,
          next_run_at, revision, inserted_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
          @schedule_key,
          "prod_sqlite_backup",
          "admin_system",
          "daily",
          "19:00",
          1,
          "never",
          nil,
          nil,
          0,
          nil,
          next_run_at,
          1,
          timestamp,
          timestamp
        ]
      )

    :ok
  end

  defp verify! do
    %{rows: [[@version]]} =
      SqliteRepo.query!("SELECT version FROM schema_migrations WHERE version = ?", [@version])

    %{rows: objects} =
      SqliteRepo.query!(
        "SELECT name FROM sqlite_master WHERE name IN (#{placeholders(@required_objects)}) ORDER BY name",
        @required_objects
      )

    if objects
       |> Enum.map(&hd/1)
       |> Enum.sort() != Enum.sort(@required_objects) do
      raise "persistent schedules migration verification failed"
    end

    %{rows: [seed]} =
      SqliteRepo.query!(
        """
        SELECT handler_key, schedule_context, cadence, daily_at_utc, enabled,
               expiration_kind, expires_at, max_occurrences, revision
        FROM bnest_schedules WHERE schedule_key = ?
        """,
        [@schedule_key]
      )

    # Tech-doc 002: "Runtime verification allows only Scheduler-owned
    # lifecycle fields to differ." `daily_at_utc`, `enabled`, and `revision`
    # are exactly that (the compatibility release's one-time convergence to
    # 18:00 UTC, and any later operator edit, must not make a subsequent
    # restart's verification fail) -- only the row's immutable identity is
    # checked here.
    case seed do
      [
        "prod_sqlite_backup",
        "admin_system",
        "daily",
        daily_at_utc,
        enabled,
        "never",
        nil,
        nil,
        revision
      ]
      when is_binary(daily_at_utc) and enabled in [0, 1] and is_integer(revision) and
             revision >= 1 ->
        :ok

      _incompatible ->
        raise "persistent schedules seed policy is incompatible"
    end

    :ok
  end

  defp placeholders(values), do: Enum.map_join(values, ",", fn _value -> "?" end)
  defp migrations_path, do: Application.app_dir(:bnest_app, "priv/sqlite_repo/migrations")

  defp iso8601(value) do
    value
    |> DateTime.truncate(:second)
    |> DateTime.to_iso8601()
  end
end
