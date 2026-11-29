defmodule BnestApp.StorageGenerationOptionTest do
  @moduledoc """
  A database generation id is url-safe base64, so it can begin with `-` (and,
  one time in 4096, with `--`). `OptionParser` reads a value that begins with
  `-` as another switch, so the two tasks that take a generation must still
  accept it, in the spaced form and in the `=` form.
  """

  use ExUnit.Case, async: true

  alias Mix.Tasks.Bnest.Storage.PurgeTestData
  alias Mix.Tasks.Bnest.Storage.Retire

  @single_dash "-Q3xZ_p9-kLmN2vB7wRtYg"
  @double_dash "--Q3xZ_p9-kLmN2vB7wRtYg"

  describe "retire" do
    test "accepts a generation that begins with a dash after a space" do
      assert %{root: "flat", generation: @single_dash, dry_run?: false} =
               Retire.parse!(["--root", "flat", "--generation", @single_dash])
    end

    test "keeps a trailing switch when the generation begins with a dash" do
      assert %{generation: @single_dash, dry_run?: true} =
               Retire.parse!(["--root", "flat", "--generation", @single_dash, "--dry-run"])
    end

    test "accepts every dash-leading generation in the equals form" do
      for generation <- [@single_dash, @double_dash] do
        assert %{generation: ^generation} =
                 Retire.parse!(["--root", "flat", "--generation=#{generation}"])
      end
    end

    test "accepts a generation that begins with two dashes after a space" do
      assert %{generation: @double_dash} =
               Retire.parse!(["--root", "flat", "--generation", @double_dash])
    end

    test "still refuses a missing generation value before a switch" do
      assert_raise Mix.Error, ~r/usage: mix bnest.storage.retire/, fn ->
        Retire.parse!(["--root", "flat", "--generation", "--dry-run"])
      end
    end
  end

  describe "purge_test_data" do
    test "accepts a generation that begins with a dash after a space" do
      assert %{generation: @single_dash, dry_run?: false} =
               PurgeTestData.parse!(["--generation", @single_dash])
    end

    test "keeps a trailing switch when the generation begins with a dash" do
      assert %{generation: @single_dash, dry_run?: true} =
               PurgeTestData.parse!(["--generation", @single_dash, "--dry-run"])
    end

    test "accepts every dash-leading generation in the equals form" do
      for generation <- [@single_dash, @double_dash] do
        assert %{generation: ^generation} = PurgeTestData.parse!(["--generation=#{generation}"])
      end
    end

    test "accepts a generation that begins with two dashes after a space" do
      assert %{generation: @double_dash} = PurgeTestData.parse!(["--generation", @double_dash])
    end

    test "still refuses a missing generation value before a switch" do
      assert_raise Mix.Error, ~r/usage: mix bnest.storage.purge_test_data/, fn ->
        PurgeTestData.parse!(["--generation", "--dry-run"])
      end
    end
  end
end
