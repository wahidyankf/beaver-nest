defmodule BnestApp.Behaviour.ReleaseAndDeploy.IntegrationAdapter do
  @moduledoc """
  The integration layer's adapter for `release_and_deploy.feature`. It runs
  the same pure model the unit adapter drives: the real boundaries the review
  binds (child processes with doubles, the service managers, the temporary
  release host) are proven by the Node suites in
  `apps/bnest-web/tools/release.test.mjs`, which the scenarios name as their
  alternative proof. The ExBdd integration execution therefore proves the
  scenario logic, never a second copy of the process harness.
  """

  alias BnestApp.Behaviour.ReleaseAndDeploy.UnitAdapter, as: Unit
  alias BnestApp.TestRuntimeRoot

  # The Node audit that release:build runs on the built artifact, from the apps/bnest-web root.
  @audit_script Path.expand("../../../tools/release-artifact-audit.mjs", __DIR__)

  @doc "Installs the model and this adapter in the scenario context."
  @spec install(map()) :: map()
  def install(context) do
    context
    |> Map.put(:commands_adapter, __MODULE__)
    |> Map.put(:commands, %{})
  end

  @doc "Nothing to release: the model is discarded with the scenario context."
  @spec release(map()) :: term()
  def release(context), do: context

  # The release:run declaration is exempt at this layer, so the pure model proves the logic.
  defdelegate declare_target(context, target), to: Unit
  defdelegate read_target_command(context), to: Unit
  defdelegate assert_target_command(context, command), to: Unit
  defdelegate record_host(context), to: Unit
  defdelegate run_release(context), to: Unit
  defdelegate assert_call_order(context, order), to: Unit
  defdelegate assert_refusal_names_test_only_module(context), to: Unit
  defdelegate assert_json_result(context, outcome), to: Unit
  defdelegate throwing_host(context, category, outcome), to: Unit
  defdelegate assert_exit_status(context, outcome, status), to: Unit
  defdelegate release_arguments(context, args), to: Unit
  defdelegate parse_arguments(context), to: Unit
  defdelegate assert_refused_exit(context, message), to: Unit
  defdelegate assert_no_host(context), to: Unit
  defdelegate artifact_state(context, revision, artifact, worktree), to: Unit
  defdelegate run_artifact_command(context, command), to: Unit
  defdelegate assert_artifact_calls(context, calls, prints), to: Unit
  defdelegate assert_artifact_failure(context, message), to: Unit
  defdelegate slot_arguments(context, command, args, state), to: Unit
  defdelegate run_slot_command(context), to: Unit
  defdelegate assert_slot_calls(context, calls, refusal), to: Unit
  defdelegate readiness_report(context, slot, report), to: Unit
  defdelegate run_readiness(context), to: Unit
  defdelegate assert_wait(context, ending), to: Unit
  defdelegate previous_slot(context, previous), to: Unit
  defdelegate run_rollback(context), to: Unit
  defdelegate assert_rollback(context, active, refusal), to: Unit
  defdelegate retire_context(context, platform, active), to: Unit
  defdelegate run_retire(context, slot), to: Unit
  defdelegate assert_retire(context, stopped, refusal), to: Unit
  defdelegate deployment_arguments(context, args), to: Unit
  defdelegate run_dispatcher(context), to: Unit
  defdelegate assert_dispatcher_refusal(context, message), to: Unit
  defdelegate config_values(context, root, origin), to: Unit
  defdelegate check_configuration(context), to: Unit
  defdelegate assert_config_refusal(context, message), to: Unit
  defdelegate assert_release_configuration(context), to: Unit
  defdelegate record_build_runs(context), to: Unit
  defdelegate run_builds(context), to: Unit
  defdelegate assert_worktrees(context), to: Unit
  defdelegate carry_source_folders(context, folders), to: Unit
  defdelegate run_source_build(context), to: Unit
  defdelegate assert_source_folder(context, folder), to: Unit
  defdelegate assert_refused(context, message), to: Unit
  defdelegate assert_no_build_step(context), to: Unit
  defdelegate platform_is(context, platform), to: Unit

  @doc """
  Writes one real compiled module, named like a test-only module, into a release directory and
  runs the real artifact audit over it. The audit's refusal is the one the release host receives.
  """
  @spec artifact_carries_test_only_module(map()) :: term()
  def artifact_carries_test_only_module(context) do
    runtime = TestRuntimeRoot.create!("release-artifact-audit")

    try do
      module = "BnestApp.Test.ReleaseAuditFixture#{System.unique_integer([:positive])}"
      [{_name, beam}] = Code.compile_string("defmodule #{module} do\nend")
      ebin = Path.join([runtime.path, "lib", "bnest_app-0.1.0", "ebin"])
      File.mkdir_p!(ebin)
      File.write!(Path.join(ebin, "Elixir.#{module}.beam"), beam)

      # Test-only: the command needs the runner's PATH and home directory, and it passes no secret.
      case System.cmd("node", [@audit_script, runtime.path], stderr_to_stdout: true) do
        # credo:disable-for-previous-line Credo.Check.Warning.LeakyEnvironment
        {output, 1} ->
          violations = for "- " <> violation <- String.split(output, "\n"), do: violation
          Unit.refuse_artifact(context, violations)

        {output, status} ->
          raise "the real artifact audit did not refuse the fixture (exit #{status}): #{output}"
      end
    after
      TestRuntimeRoot.cleanup!(runtime)
    end
  end

  defdelegate pick_adapter(context), to: Unit
  defdelegate assert_adapter(context, adapter, message), to: Unit
end
