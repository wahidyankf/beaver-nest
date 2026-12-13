defmodule BnestApp.UnregisteredHandlerTest do
  # The scheduler runs only the handler registered for a schedule, on the real run database. A due
  # schedule whose handler key no task registers is refused as an unknown handler: its claimed run
  # is recorded as a failed attempt, and no verified run exists under that handler key.
  use ExUnit.Case, async: false

  alias BnestApp.Release.Migrations.PersistentSchedules
  alias BnestApp.Scheduler
  alias BnestApp.Storage.Adapters.SqliteCoordinator
  alias BnestApp.Test.Seeds.Schedules
  alias BnestApp.TestRuntimeRoot

  @now ~U[2026-08-30 20:00:00Z]

  setup do
    runtime = TestRuntimeRoot.create!("unregistered-handler")
    database_path = Path.join(runtime.sqlite_path, "bnest.sqlite3")
    :ok = SqliteCoordinator.ensure_started!(database_path)
    :ok = PersistentSchedules.apply_and_verify!(@now)

    on_exit(fn ->
      SqliteCoordinator.stop()
      TestRuntimeRoot.cleanup!(runtime)
    end)

    :ok
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: The scheduler runs only registered handlers
  test "a due schedule whose handler nobody registered is refused and records no verified run" do
    key = "unregistered-family-daily"
    :ok = Schedules.put_test_schedule(key, "family", "unregistered", @now)

    claim = @now |> Scheduler.claim_due() |> Enum.find(&(&1.schedule_key == key))
    assert %{schedule_key: ^key} = claim
    assert :ok = Scheduler.execute(claim, @now)

    assert [%{state: "retryable", failure_category: "unknown_handler"}] =
             Enum.filter(Schedules.runs(), &(&1.schedule_key == key))

    assert Scheduler.verified_runs("unregistered") == []
  end
end
