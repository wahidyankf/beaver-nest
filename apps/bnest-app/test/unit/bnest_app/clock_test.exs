defmodule BnestApp.ClockTest do
  use ExUnit.Case, async: true

  alias BnestApp.Clock

  test "utc_now is a UTC time" do
    assert %DateTime{time_zone: "Etc/UTC"} = Clock.utc_now()
  end

  test "monotonic_ms and system_time are integers" do
    assert is_integer(Clock.monotonic_ms())
    assert is_integer(Clock.system_time())
  end
end
