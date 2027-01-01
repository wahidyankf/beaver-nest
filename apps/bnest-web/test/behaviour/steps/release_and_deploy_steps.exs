defmodule BnestApp.Behaviour.ReleaseAndDeploySteps do
  @moduledoc """
  Bindings for `specs/apps/bnest/web-be/behaviours/release_and_deploy.feature`.

  Each step delegates to the adapter the layer installed
  (`ReleaseAndDeploy.UnitAdapter` for the unit layer,
  `ReleaseAndDeploy.IntegrationAdapter` for the integration layer). A Given
  or When records what it observed, and a Then asserts that recorded
  evidence, so no step is a placeholder or a success literal.
  """

  use ExBdd.StepDefinition

  alias BnestApp.Behaviour.IntegrationHomePageDriver
  alias BnestApp.Behaviour.ReleaseAndDeploy.IntegrationAdapter, as: Integration
  alias BnestApp.Behaviour.ReleaseAndDeploy.UnitAdapter, as: Unit

  defp adapter(%{behaviour_driver: IntegrationHomePageDriver}), do: Integration
  defp adapter(_), do: Unit

  # The hooks install the web drivers, not the commands adapter: the first
  # commands step of a scenario installs it, later steps reuse the state.
  defp commands(context) do
    if Map.has_key?(context, :commands), do: context, else: adapter(context).install(context)
  end

  # release:run never admits itself to HIPPO (BN-REL-22).

  step("the bnest-web target {string} is declared", %{args: [target]} = context) do
    context = commands(context)
    adapter(context).declare_target(context, target)
  end

  step("the release target command is read", context) do
    context = commands(context)
    adapter(context).read_target_command(context)
  end

  step(
    "its command runs {string} and names no HIPPO admission",
    %{args: [command]} = context
  ) do
    context = commands(context)
    adapter(context).assert_target_command(context, command)
  end

  # release:run builds an immutable artifact, promotes it, and prints one
  # JSON result (BN-REL-01, BN-DOC-04).

  step("a release host records its calls", context) do
    context = commands(context)
    adapter(context).record_host(context)
  end

  step("release:run runs for the revision", context) do
    context = commands(context)
    adapter(context).run_release(context)
  end

  step("the recorded call order is {string}", %{args: [order]} = context) do
    context = commands(context)
    adapter(context).assert_call_order(context, order)
  end

  # A built artifact that carries test-only code stops the release before its manifest is
  # written (BN-REL-05).

  step("a built release artifact carries a test-only module", context) do
    context = commands(context)
    adapter(context).artifact_carries_test_only_module(context)
  end

  step("the refusal names the test-only module", context) do
    context = commands(context)
    adapter(context).assert_refusal_names_test_only_module(context)
  end

  step(
    "the printed line is one JSON result with outcome {string}",
    %{args: [outcome]} = context
  ) do
    context = commands(context)
    adapter(context).assert_json_result(context, outcome)
  end

  # release exits 0 for passed, queued, and deferred and 1 for every other
  # outcome (BN-REL-02).

  step(
    "a release host throws {string} with outcome {string}",
    %{args: [category, outcome]} = context
  ) do
    context = commands(context)
    adapter(context).throwing_host(context, category, outcome)
  end

  step(
    "the printed JSON carries outcome {string} and the exit status is {int}",
    %{args: [outcome, status]} = context
  ) do
    context = commands(context)
    adapter(context).assert_exit_status(context, outcome, status)
  end

  # The removed --mode flag fails closed before any host exists (ADR 008).

  step("the release arguments are {string}", %{args: [args]} = context) do
    context = commands(context)
    adapter(context).release_arguments(context, args)
  end

  step("release:run parses its arguments", context) do
    context = commands(context)
    adapter(context).parse_arguments(context)
  end

  step(
    "it exits with a non-zero status and its stderr says {string}",
    %{args: [message]} = context
  ) do
    context = commands(context)
    adapter(context).assert_refused_exit(context, message)
  end

  step("no host is created", context) do
    context = commands(context)
    adapter(context).assert_no_host(context)
  end

  # release:build, release:migrate, and release:converge each run one step
  # against the immutable artifact (BN-REL-06).

  step(
    "the release artifact for {string} is {string} and the worktree is {string}",
    %{args: [revision, artifact, worktree]} = context
  ) do
    context = commands(context)
    adapter(context).artifact_state(context, revision, artifact, worktree)
  end

  step("the {string} command runs with its doubles", %{args: [command]} = context) do
    context = commands(context)
    adapter(context).run_artifact_command(context, command)
  end

  step("it records {string} and prints {string}", %{args: [calls, prints]} = context) do
    context = commands(context)
    adapter(context).assert_artifact_calls(context, calls, prints)
  end

  step("a failure reports {string}", %{args: [failure]} = context) do
    context = commands(context)
    adapter(context).assert_artifact_failure(context, failure)
  end

  # deploy:prepare and deploy:promote take a blue or green slot (BN-REL-07).

  step(
    "the deploy command {string} is invoked with {string} against {string}",
    %{args: [command, args, state]} = context
  ) do
    context = commands(context)
    adapter(context).slot_arguments(context, command, args, state)
  end

  step("the slot command runs with its doubles", context) do
    context = commands(context)
    adapter(context).run_slot_command(context)
  end

  step("it records {string} and refuses {string}", %{args: [calls, refusal]} = context) do
    context = commands(context)
    adapter(context).assert_slot_calls(context, calls, refusal)
  end

  # Promotion waits up to 60 seconds for the slot to report its revision
  # (BN-REL-08).

  step("the {string} slot reports {string}", %{args: [slot, report]} = context) do
    context = commands(context)
    adapter(context).readiness_report(context, slot, report)
  end

  step("the readiness wait runs with its doubles", context) do
    context = commands(context)
    adapter(context).run_readiness(context)
  end

  step("it ends with {string}", %{args: [ending]} = context) do
    context = commands(context)
    adapter(context).assert_wait(context, ending)
  end

  # deploy:rollback returns traffic to the previous slot or refuses (BN-REL-09).

  step("the previous slot is {string}", %{args: [previous]} = context) do
    context = commands(context)
    adapter(context).previous_slot(context, previous)
  end

  step("rollback runs with its doubles", context) do
    context = commands(context)
    adapter(context).run_rollback(context)
  end

  step("it activates {string} or refuses {string}", %{args: [active, refusal]} = context) do
    context = commands(context)
    adapter(context).assert_rollback(context, active, refusal)
  end

  # deploy:retire stops a slot through the platform service adapter and
  # refuses the active slot (BN-REL-10).

  step(
    "the platform is {string} and the active slot is {string}",
    %{args: [platform, active]} = context
  ) do
    context = commands(context)
    adapter(context).retire_context(context, platform, active)
  end

  step("retire runs for {string} with its doubles", %{args: [slot]} = context) do
    context = commands(context)
    adapter(context).run_retire(context, slot)
  end

  step("it stops {string} or refuses {string}", %{args: [stopped, refusal]} = context) do
    context = commands(context)
    adapter(context).assert_retire(context, stopped, refusal)
  end

  # A missing revision or an unknown deployment command is refused (BN-REL-11).

  step("the deployment arguments are {string}", %{args: [args]} = context) do
    context = commands(context)
    adapter(context).deployment_arguments(context, args)
  end

  step("the dispatcher runs with its doubles", context) do
    context = commands(context)
    adapter(context).run_dispatcher(context)
  end

  step(
    "it refuses {string} on stderr with exit 1 and no side effect",
    %{args: [message]} = context
  ) do
    context = commands(context)
    adapter(context).assert_dispatcher_refusal(context, message)
  end

  # A deploy root inside the repository or a production origin that is not a
  # bare HTTPS origin is refused (BN-REL-12).

  step(
    "the deploy root is {string} and the production origin is {string}",
    %{args: [root, origin]} = context
  ) do
    context = commands(context)
    adapter(context).config_values(context, root, origin)
  end

  step("the deployment configuration is checked", context) do
    context = commands(context)
    adapter(context).check_configuration(context)
  end

  step("it refuses {string}", %{args: [message]} = context) do
    context = commands(context)
    adapter(context).assert_config_refusal(context, message)
  end

  step(
    "release:run reports outcome {string} with errorCategory {string}",
    %{args: ["failed", "configuration"]} = context
  ) do
    context = commands(context)
    adapter(context).assert_release_configuration(context)
  end

  # The release builds in a detached worktree and removes it afterwards,
  # also when the build fails (BN-REL-13).

  step("a release build records its run calls", context) do
    context = commands(context)
    adapter(context).record_build_runs(context)
  end

  step("the build succeeds and when the build throws", context) do
    context = commands(context)
    adapter(context).run_builds(context)
  end

  step(
    "both runs add and remove the same detached worktree and the checkout is unchanged",
    context
  ) do
    context = commands(context)
    adapter(context).assert_worktrees(context)
  end

  # Build uses the source folder it carries
  # (BN-REL-19), refuses a revision that carries neither (BN-REL-20), and prefers
  # the current folder when it carries both (BN-REL-21).

  step(
    "a detached worktree of the built revision carries {string} and no other source folder",
    %{args: [folder]} = context
  ) do
    context = commands(context)
    adapter(context).carry_source_folders(context, [folder])
  end

  step(
    "a detached worktree of the built revision carries neither {string} nor {string}",
    %{args: [_current, _pre_rename]} = context
  ) do
    context = commands(context)
    adapter(context).carry_source_folders(context, [])
  end

  step(
    "a detached worktree of the built revision carries {string} and {string}",
    %{args: [first, second]} = context
  ) do
    context = commands(context)
    adapter(context).carry_source_folders(context, [first, second])
  end

  step("the release build runs in that worktree", context) do
    context = commands(context)
    adapter(context).run_source_build(context)
  end

  step("the build runs from {string} in that worktree", %{args: [folder]} = context) do
    context = commands(context)
    adapter(context).assert_source_folder(context, folder)
  end

  step(
    "the release stops with {string} and runs no build step",
    %{args: [message]} = context
  ) do
    context = commands(context)
    context = adapter(context).assert_refused(context, message)
    adapter(context).assert_no_build_step(context)
  end

  # The release tool picks the service manager for the platform and stops on
  # any other platform (BN-REL-15).

  step("the platform is {string}", %{args: [platform]} = context) do
    context = commands(context)
    adapter(context).platform_is(context, platform)
  end

  step("the service adapter is picked", context) do
    context = commands(context)
    adapter(context).pick_adapter(context)
  end

  step("it uses {string} or stops with {string}", %{args: [adapter, message]} = context) do
    context = commands(context)
    adapter(context).assert_adapter(context, adapter, message)
  end
end
