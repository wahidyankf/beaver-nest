defmodule BnestApp.Storage.Domain.LocationTest do
  use ExUnit.Case, async: true

  alias BnestApp.Storage.Domain.Location

  defp missing,
    do: %{lstat: fn _path -> {:error, :enoent} end, stat: fn _path -> {:error, :enoent} end}

  test "the default directory follows the storage profile" do
    assert Location.default_directory(:production) == Location.production_data_directory()
    assert Location.production_data_directory() =~ ~r{/bnest/data/prod$}

    assert Location.default_directory({:test, "run-unit"}) ==
             Location.test_data_directory("run-unit")

    assert Location.test_data_directory("run-unit") =~ ~r{/bnest/data/test/runs/run-unit$}
  end

  test "a test profile needs a run identifier" do
    assert_raise ArgumentError, "BNEST_TEST_RUN_ID is required", fn ->
      Location.test_data_directory("")
    end
  end

  test "rejects a directory that is not a path" do
    assert Location.validate(nil, missing()) == {:error, :not_absolute}
  end

  test "accepts a private directory that does not exist yet" do
    assert Location.validate("/srv/bnest-unit/data", missing()) == {:ok, "/srv/bnest-unit/data"}
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/test_isolation.feature: Each test run keeps its own data directory and needs a run identifier
  test "each test run keeps its own data directory and needs a run identifier" do
    first = Location.test_data_directory("run-first")
    second = Location.test_data_directory("run-second")

    assert first != second
    assert first =~ ~r{/bnest/data/test/runs/run-first$}
    assert second =~ ~r{/bnest/data/test/runs/run-second$}

    assert_raise ArgumentError, "BNEST_TEST_RUN_ID is required", fn ->
      Location.test_data_directory("")
    end
  end
end
