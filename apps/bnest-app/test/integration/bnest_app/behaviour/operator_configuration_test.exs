defmodule BnestApp.Behaviour.OperatorConfigurationIntegrationTest do
  @moduledoc """
  Integration tests for the bound operator_configuration.feature scenario.
  Exempt scenarios need no marker here; their tags are the proof.
  """

  use ExUnit.Case, async: false

  alias BnestApp.Behaviour.OperatorConfiguration.IntegrationAdapter, as: Adapter

  defp context, do: Adapter.install(%{})

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/operator_configuration.feature: Readiness fails closed while the named peer slot does not answer
  test "readiness fails closed while the peer does not answer" do
    for {peer, reachable, live, ready, health} <- [
          {"(unset)", "(n/a)", "live", "ready", "200 ready"},
          {"test-peer@test-host", "no", "live", "not_ready", "503 not_ready"}
        ] do
      context()
      |> Adapter.peer_env(peer, reachable)
      |> Adapter.check_readiness()
      |> Adapter.assert_readiness(live, ready, health)
    end
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/operator_configuration.feature: BNEST_STORAGE_CONFIG moves the storage pointer file
  test "the real storage pointer adapter follows BNEST_STORAGE_CONFIG and its setting" do
    for {variable, setting, pointer} <- [
          {"/runs/one/storage.json", "(unset)", "/runs/one/storage.json"},
          {"(unset)", "/runs/two/storage.json", "/runs/two/storage.json"},
          {"/runs/one/storage.json", "/runs/two/storage.json", "/runs/one/storage.json"},
          {"(unset)", "(unset)", "(default)"}
        ] do
      context()
      |> Adapter.storage_pointer_env(variable, setting)
      |> Adapter.resolve_storage_pointer()
      |> Adapter.assert_storage_pointer(pointer)
    end
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/operator_configuration.feature: BNEST_BACKUP_CONFIG and BNEST_REPOSITORY_ROOT find backups
  test "the real backup adapters follow their variables and settings" do
    for {config_variable, config_setting, config, root_variable, root_setting, root} <- [
          {"/runs/one/backup.json", "/runs/two/backup.json", "/runs/one/backup.json",
           "/runs/one/repo", "(unset)", "/runs/one/repo"},
          {"(unset)", "/runs/two/backup.json", "/runs/two/backup.json", "(unset)",
           "/runs/two/repo", "/runs/two/repo"},
          {"(unset)", "(unset)", "(default)", "(unset)", "(unset)", "(default)"},
          {"(unset)", "(unset)", "(default)", "/runs/one/repo", "/runs/two/repo",
           "/runs/two/repo"}
        ] do
      context()
      |> Adapter.backup_config_env(config_variable, config_setting)
      |> Adapter.backup_root_env(root_variable, root_setting)
      |> Adapter.resolve_backup()
      |> Adapter.assert_backup(config, root)
    end
  end
end
