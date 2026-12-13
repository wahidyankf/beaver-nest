defmodule BnestApp.Storage.TestRunDirectoryTest do
  use ExUnit.Case, async: false

  alias BnestApp.TestRuntimeRoot

  @app_root Path.expand("../../../..", __DIR__)

  setup do
    first = TestRuntimeRoot.create!("test-run-directory-first")
    second = TestRuntimeRoot.create!("test-run-directory-second")

    on_exit(fn ->
      TestRuntimeRoot.cleanup!(first)
      TestRuntimeRoot.cleanup!(second)
    end)

    {:ok, first: first, second: second}
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/test_isolation.feature: Each test run keeps its own data directory and needs a run identifier
  test "separate test processes resolve separate run folders, with an empty run id refused",
       %{first: first, second: second} do
    first_directory = resolve_directory!(first.run_id)
    second_directory = resolve_directory!(second.run_id)

    assert first_directory == first.sqlite_path
    assert second_directory == second.sqlite_path
    assert first_directory != second_directory

    for {directory, run_id} <- [
          {first_directory, first.run_id},
          {second_directory, second.run_id}
        ] do
      assert Path.dirname(directory) == TestRuntimeRoot.sqlite_runs_root()
      assert Path.basename(directory) == run_id
    end

    assert {status, output} = spawn_resolve("")
    assert status != 0
    assert output =~ "BNEST_TEST_RUN_ID is required"
  end

  # Each spawn is its own BEAM node with the test configuration, as the Family Chat migration
  # test does. The unit layer resolves the directory without creating a run root. System.cmd
  # drops an empty env value, so env(1) names the variables.
  defp spawn_resolve(run_id) do
    # Test-only: the command needs the runner's PATH and home directory, and it passes no secret.
    {output, status} =
      System.cmd(
        # credo:disable-for-previous-line Credo.Check.Warning.LeakyEnvironment
        "env",
        [
          "BNEST_TEST_RUN_ID=#{run_id}",
          "BNEST_TEST_LAYER=unit",
          "MIX_ENV=test",
          "mix",
          "run",
          "--no-start",
          "--no-compile",
          "-e",
          "IO.puts(BnestApp.Storage.default_directory())"
        ],
        cd: @app_root,
        stderr_to_stdout: true
      )

    {status, output}
  end

  defp resolve_directory!(run_id) do
    assert {0, output} = spawn_resolve(run_id)

    output
    |> String.trim()
    |> String.split("\n")
    |> List.last()
  end
end
