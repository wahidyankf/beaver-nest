import test, { beforeEach } from "node:test";

import {
  isolatedDeploymentTool,
  deploymentSecrets,
  completeDeployEnv,
  expectDeploymentFailure,
  deploymentTempRoot,
  makeDeploymentPaths,
  recordingService,
} from "./release-test-support-03.mjs";

import { revision } from "./release-test-support-01.mjs";
import { systemdLog } from "./release-test-support-05.mjs";

import { mkdirSync, rmSync, writeFileSync } from "node:fs";

import path from "node:path";

import {
  captureStdout,
  createDeploymentTool,
  worktreeRoot,
} from "./release-test-support-02.mjs";
import { withEnvironment } from "./release-test-support-06.mjs";

import assert from "node:assert/strict";
import { failure, asText } from "./release-test-values.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

/** `release:migrate` runs the artifact's persistent-schedules migration with the secure-cookie production environment. */
async function migrateSection() {
  /** @type {{ command: string, args: readonly string[], env?: Record<string, string | undefined> | undefined }[]} */
  const runs = [];
  /** @type {string[]} */
  const reads = [];
  /** @type {unknown[]} */
  const serviceCalls = [];
  const { tool, root } = isolatedDeploymentTool({
    commandArguments: ["release:migrate", "--revision", revision],
    reads,
    runs,
    serviceCalls,
  });
  mkdirSync(path.join(root, "releases", revision), { recursive: true });
  const secrets = deploymentSecrets(root);
  await withEnvironment(completeDeployEnv(root, secrets), () => {
    const printed = captureStdout(() => tool.dispatch("release:migrate"));
    assert.equal(printed, "");
  });
  assert.equal(runs.length, 1);
  assert.equal(
    runs[0]?.command,
    path.join(root, "releases", revision, "bin", "bnest_app"),
  );
  assert.deepEqual(runs[0].args, [
    "eval",
    "BnestApp.Release.Migrations.PersistentSchedules.apply_and_verify!(DateTime.utc_now())",
  ]);
  /** @type {[string, string][]} */
  const table1 = [
    ["BNEST_STABLE", "true"],
    ["BNEST_RUNTIME_ROOT", path.join(root, "runtime")],
    ["BNEST_COOKIE_SECURE", "true"],
    ["PHX_HOST", "service.example"],
    ["RELEASE_DISTRIBUTION", "none"],
    ["RELEASE_COOKIE", "synthetic-cookie"],
    ["SECRET_KEY_BASE", "synthetic-secret"],
  ];
  for (const [key, value] of table1) {
    assert.equal(
      runs[0].env?.[asText(key)],
      value,
      `migration env carries ${key}`,
    );
  }
  rmSync(root, { force: true, recursive: true });
}

/** `release:converge` runs the family-chat convergence once, with the same environment shape. */
async function convergeSection() {
  /** @type {{ command: string, args: readonly string[], env?: Record<string, string | undefined> | undefined }[]} */
  const runs = [];
  /** @type {string[]} */
  const reads = [];
  /** @type {unknown[]} */
  const serviceCalls = [];
  const { tool, root } = isolatedDeploymentTool({
    commandArguments: ["release:converge", "--revision", revision],
    reads,
    runs,
    serviceCalls,
  });
  mkdirSync(path.join(root, "releases", revision), { recursive: true });
  const secrets = deploymentSecrets(root);
  await withEnvironment(completeDeployEnv(root, secrets), () => {
    captureStdout(() => tool.dispatch("release:converge"));
  });
  assert.equal(runs.length, 1);
  assert.equal(
    runs[0]?.command,
    path.join(root, "releases", revision, "bin", "bnest_app"),
  );
  assert.deepEqual(runs[0].args, [
    "eval",
    "BnestApp.Release.Migrations.FamilyChat.converge_after_drain!()",
  ]);
  assert.equal(runs[0].env?.["RELEASE_DISTRIBUTION"], "none");
  assert.equal(runs[0].env["RELEASE_COOKIE"], "synthetic-cookie");
  rmSync(root, { force: true, recursive: true });
}

/** `release:build` refuses an existing release and prints the built revision. */
async function buildRefusesExisting() {
  /** @type {{ command: string, args: readonly string[], env?: Record<string, string | undefined> | undefined }[]} */
  const runs = [];
  /** @type {unknown[]} */
  const serviceCalls = [];
  const worktree = deploymentTempRoot("deploy-worktree");
  const root = deploymentTempRoot("deploy-build");
  /**
   * @param {string} command
   * @param {readonly string[]} commandArguments
   * @returns {string}
   */
  const output = (command, commandArguments) => {
    const expected = ["git", "-C", worktree];
    assert.deepEqual(
      [command, ...commandArguments.slice(0, expected.length - 1)],
      expected,
    );
    return revision;
  };
  const buildTool = createDeploymentTool({
    commandArguments: ["release:build"],
    deploymentRoot: root,
    output,
    paths: makeDeploymentPaths(root),
    run: (command, args, options = {}) => {
      runs.push({ args, command, env: options.env });
      return { status: 0, stdout: "" };
    },
    service: recordingService(serviceCalls),
  });
  const printed = await withEnvironment(
    { BNEST_DEPLOY_WORKTREE: worktree },
    () => captureStdout(() => buildTool.dispatch("release:build")),
  );
  assert.equal(printed, `${revision}\n`);
  assert.deepEqual(
    runs.map(({ command }) => command),
    ["pnpm", "mix", "mix", "mix", "mix"],
  );
  assert.deepEqual(serviceCalls, [
    [
      "copy-release",
      path.join(root, "build", revision, "rel", "bnest_app"),
      path.join(root, "releases", revision),
    ],
  ]);

  // A second build refuses to overwrite the immutable artifact.
  mkdirSync(path.join(root, "releases", revision), { recursive: true });
  const again = await withEnvironment({ BNEST_DEPLOY_WORKTREE: worktree }, () =>
    expectDeploymentFailure(() => buildTool.dispatch("release:build")),
  );
  assert.equal(
    failure(again).message,
    `Release ${revision} already exists; refuse to overwrite an immutable artifact.`,
  );
  rmSync(root, { force: true, recursive: true });
  rmSync(worktree, { force: true, recursive: true });
}

/** `release:build` refuses a worktree inside the repository before any build. */
async function buildRefusesWorktree() {
  /** @type {{ command: string, args: readonly string[], env?: Record<string, string | undefined> | undefined }[]} */
  const runs = [];
  /** @type {string[]} */
  const reads = [];
  /** @type {unknown[]} */
  const serviceCalls = [];
  const { tool, root } = isolatedDeploymentTool({
    commandArguments: ["release:build"],
    reads,
    runs,
    serviceCalls,
  });
  const error = await withEnvironment(
    { BNEST_DEPLOY_WORKTREE: worktreeRoot },
    () => expectDeploymentFailure(() => tool.dispatch("release:build")),
  );
  assert.equal(
    failure(error).message,
    "BNEST_DEPLOY_WORKTREE must be an isolated Git worktree.",
  );
  assert.equal(runs.length, 0);
  rmSync(root, { force: true, recursive: true });
}

/**
 * Both release commands refuse an artifact that does not exist.
 * @param {string} command
 */
async function refuseMissingArtifact(command) {
  /** @type {{ command: string, args: readonly string[], env?: Record<string, string | undefined> | undefined }[]} */
  const runs = [];
  /** @type {string[]} */
  const reads = [];
  /** @type {unknown[]} */
  const serviceCalls = [];
  const { tool, root } = isolatedDeploymentTool({
    commandArguments: [command, "--revision", revision],
    reads,
    runs,
    serviceCalls,
  });
  const secrets = deploymentSecrets(root);
  const error = await withEnvironment(completeDeployEnv(root, secrets), () =>
    expectDeploymentFailure(() => tool.dispatch(command)),
  );
  assert.equal(failure(error).message, `Release ${revision} does not exist.`);
  assert.equal(runs.length, 0);
  rmSync(root, { force: true, recursive: true });
}

// BN-REL-06: release:build, release:migrate, and release:converge each run
// one step against the immutable artifact.
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: release:build, release:migrate, and release:converge each run one step against the immutable artifact
await test("deployment: release steps run one step each against the immutable artifact", async () => {
  // `release:migrate` runs the artifact's persistent-schedules migration with
  // the secure-cookie production environment.
  await migrateSection();

  // `release:converge` runs the family-chat convergence once, same env shape.
  await convergeSection();

  // Both refuse an artifact that does not exist.
  for (const command of ["release:migrate", "release:converge"]) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each command builds its own environment, so they run one at a time
    await refuseMissingArtifact(command);
  }

  // `release:build` refuses an existing release and prints the built revision.
  await buildRefusesExisting();

  // `release:build` refuses a worktree inside the repository before any build.
  await buildRefusesWorktree();
});
