defmodule BnestApp.Clock.Adapters.SystemClock do
  @moduledoc "The clock of the running VM: the only module that reads the system clock."

  @spec utc_now() :: DateTime.t()
  def utc_now, do: DateTime.utc_now()

  @spec monotonic_ms() :: integer()
  def monotonic_ms, do: System.monotonic_time(:millisecond)

  @spec system_time() :: integer()
  def system_time, do: System.system_time()
end
