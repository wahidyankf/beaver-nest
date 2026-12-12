defmodule BnestApp.Clock do
  @moduledoc """
  The system clock: the one source of the current time that application code uses.

  A facade takes the time from here, and a test passes a fixed `:now` option instead of reading the
  wall clock. Only `BnestApp.Clock.Adapters.SystemClock` reads the clock. This is a shared technical
  kernel, not a business context, so it holds no domain rule.
  """

  use Boundary, top_level?: true, type: :strict, deps: [], exports: []

  alias BnestApp.Clock.Adapters.SystemClock

  @doc "The current UTC time."
  @spec utc_now() :: DateTime.t()
  def utc_now, do: SystemClock.utc_now()

  @doc "The monotonic time in milliseconds, for measuring an elapsed duration."
  @spec monotonic_ms() :: integer()
  def monotonic_ms, do: SystemClock.monotonic_ms()

  @doc "The system time in native units, for telemetry measurements."
  @spec system_time() :: integer()
  def system_time, do: SystemClock.system_time()
end
