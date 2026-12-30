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
  mkdirSync(path.join(worktree, "apps", "bnest-web"), { recursive: true });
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
// @scenario specs/apps/bnest/web-be/behaviours/release_and_deploy.feature: release:build, release:migrate, and release:converge each run one step against the immutable artifact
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

/**
 * Runs release:build against a detached worktree that carries the given source folders, and returns
 * every command the build ran. A refusal is returned, not thrown, so the caller can assert on it.
 * @param {string[]} folders
 * @returns {Promise<{ runs: { command: string, args: readonly string[], cwd?: string | undefined }[], worktree: string, printed?: string, error?: unknown }>}
 */
async function buildFromSourceFolders(folders) {
  /** @type {{ command: string, args: readonly string[], cwd?: string | undefined }[]} */
  const runs = [];
  const worktree = deploymentTempRoot("deploy-source-worktree");
  const root = deploymentTempRoot("deploy-source-build");
  for (const folder of folders) {
    mkdirSync(path.join(worktree, folder), { recursive: true });
  }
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
      runs.push({ args, command, cwd: options.cwd });
      return { status: 0, stdout: "" };
    },
    service: recordingService([]),
  });
  /** @type {{ runs: { command: string, args: readonly string[], cwd?: string | undefined }[], worktree: string, printed?: string, error?: unknown }} */
  const result = { runs, worktree };
  await withEnvironment({ BNEST_DEPLOY_WORKTREE: worktree }, () => {
    // A refusal sets exit code 1 before it throws; restore it, as expectDeploymentFailure does.
    const savedExitCode = process.exitCode;
    process.exitCode = undefined;
    try {
      result.printed = captureStdout(() => buildTool.dispatch("release:build"));
    } catch (error) {
      assert.equal(process.exitCode, 1);
      result.error = error;
    } finally {
      process.exitCode = savedExitCode;
    }
  });
  rmSync(root, { force: true, recursive: true });
  return result;
}

/**
 * Runs release:build from a detached worktree that carries one source folder, and checks that every
 * mix step runs from that folder.
 * @param {string} folder
 */
async function assertBuildsFromSourceFolder(folder) {
  const { runs, worktree, printed, error } = await buildFromSourceFolders([
    folder,
  ]);
  assert.equal(error, undefined, `release:build builds ${folder}`);
  assert.equal(printed, `${revision}\n`);
  const mixRuns = runs.filter(({ command }) => command === "mix");
  assert.deepEqual(
    mixRuns.map(({ command }) => command),
    ["mix", "mix", "mix", "mix"],
  );
  for (const run of mixRuns) {
    assert.equal(run.cwd, path.join(worktree, folder));
  }
  assert.equal(runs[0]?.cwd, worktree, "pnpm installs at the worktree root");
  rmSync(worktree, { force: true, recursive: true });
}

// BN-REL-19: a revision from before the rename builds from its own source folder, and the
// current one from apps/bnest-web. Each folder is its own case, so no build waits on another's
// environment.
// @scenario specs/apps/bnest/web-be/behaviours/release_and_deploy.feature: Build uses the source folder it carries
await test("deployment: release:build builds from apps/bnest-app", async () => {
  await assertBuildsFromSourceFolder("apps/bnest-app");
});

// @scenario specs/apps/bnest/web-be/behaviours/release_and_deploy.feature: Build uses the source folder it carries
await test("deployment: release:build builds from apps/bnest-web", async () => {
  await assertBuildsFromSourceFolder("apps/bnest-web");
});

// BN-REL-20: a built revision with neither source folder is refused before any build step.
// @scenario specs/apps/bnest/web-be/behaviours/release_and_deploy.feature: Refuse a revision with no source folder
await test("deployment: release:build refuses a built revision that carries neither source folder", async () => {
  const { runs, worktree, error } = await buildFromSourceFolders([]);
  assert.equal(
    failure(error).message,
    "Built revision has neither apps/bnest-web nor apps/bnest-app; the release refuses to build.",
  );
  assert.equal(runs.length, 0, "no build step runs");
  rmSync(worktree, { force: true, recursive: true });
});

// BN-REL-21: when both source folders exist, the current one wins.
// @scenario specs/apps/bnest/web-be/behaviours/release_and_deploy.feature: Both folders build from apps/bnest-web
await test("deployment: release:build prefers apps/bnest-web when both source folders exist", async () => {
  const { runs, worktree, error } = await buildFromSourceFolders([
    "apps/bnest-web",
    "apps/bnest-app",
  ]);
  assert.equal(error, undefined);
  for (const run of runs.filter(({ command }) => command === "mix")) {
    assert.equal(run.cwd, path.join(worktree, "apps/bnest-web"));
  }
  rmSync(worktree, { force: true, recursive: true });
});
