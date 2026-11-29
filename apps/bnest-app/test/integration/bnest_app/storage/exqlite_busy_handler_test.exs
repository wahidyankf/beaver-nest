defmodule BnestApp.ExqliteBusyHandlerTest do
  @moduledoc """
  A SQLite connection waiting in its busy handler for the database's write lock must not
  hold up anything outside that connection. exqlite 0.40 made the cleanup of a statement
  wait for the connection lock, which the busy handler holds for up to the busy timeout. The
  cleanup runs on whichever scheduler drops the last reference to the statement, so one
  waiting connection could block the schedulers, including the lock holder's own process,
  until the busy timeout ended: two concurrent chat sends then stalled for the whole 5 s.
  """

  # Not async: it drives raw connections to one database file and checks scheduling latency.
  use ExUnit.Case, async: false

  alias BnestApp.TestRuntimeRoot
  alias Exqlite.Sqlite3

  @busy_timeout_ms 3_000
  @owners 8

  test "dropping statements does not wait for their connection's busy handler" do
    runtime = TestRuntimeRoot.create!("exqlite-busy-handler")
    on_exit(fn -> TestRuntimeRoot.cleanup!(runtime) end)
    path = Path.join(runtime.sqlite_path, "busy.sqlite3")

    {:ok, holder} = Sqlite3.open(path)
    :ok = Sqlite3.execute(holder, "PRAGMA journal_mode=WAL")
    {:ok, waiter} = Sqlite3.open(path)
    :ok = Sqlite3.set_busy_timeout(waiter, @busy_timeout_ms)

    test_pid = self()

    # Each process prepares and finalizes a statement on the waiting connection and keeps the
    # reference until it is told to end, which is when the reference is dropped.
    owners =
      for _ <- 1..@owners do
        spawn_monitor(fn ->
          {:ok, statement} = Sqlite3.prepare(waiter, "SELECT 1")
          :ok = Sqlite3.release(waiter, statement)
          send(test_pid, :prepared)

          receive do
            :drop -> :ok
          end
        end)
      end

    for _ <- 1..@owners, do: assert_receive(:prepared, 1_000)

    :ok = Sqlite3.execute(holder, "BEGIN IMMEDIATE")
    waiting = Task.async(fn -> Sqlite3.execute(waiter, "BEGIN IMMEDIATE") end)
    # Let the waiting connection enter its busy handler.
    Process.sleep(300)

    started_at = System.monotonic_time(:millisecond)

    for {owner, _monitor} <- owners, do: send(owner, :drop)

    for {owner, monitor} <- owners,
        do: assert_receive({:DOWN, ^monitor, :process, ^owner, _reason}, 10_000)

    # The writer lets go once the statements are dropped, so the wait is released at once.
    :ok = Sqlite3.execute(holder, "ROLLBACK")
    elapsed = System.monotonic_time(:millisecond) - started_at
    waited = Task.await(waiting, 10_000)
    :ok = Sqlite3.close(waiter)
    :ok = Sqlite3.close(holder)

    assert elapsed < @busy_timeout_ms / 2
    assert waited == :ok
  end
end
