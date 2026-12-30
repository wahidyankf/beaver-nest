import test, { beforeEach } from "node:test";
import { deploymentTempRoot } from "./release-test-support-03.mjs";
import { MachineHost } from "./release.mjs";
import assert from "node:assert/strict";
import { systemdLog } from "./release-test-support-05.mjs";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
// oxlint-disable-next-line import/max-dependencies -- the scenario composes several doubles, and one import per double keeps each seam visible
import { revision } from "./release-test-support-01.mjs";
import { failure } from "./release-test-values.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

// The git arguments that open and close the build worktree.
const worktreeAdd = ["worktree", "add", "--detach"];
const worktreeRemove = ["git", "worktree", "remove", "--force"];

/**
 * The release builds in a detached worktree and removes it afterwards.
 * @param {string} root
 */
/**
 * The build step fails at pnpm install: the worktree is still removed.
 * @param {string} root
 * @returns {Promise<{ host: import("./release.mjs").MachineHost, calls: string[][], evidenceIds: string[] }>}
 */
async function failedBuildScenario(root) {
  const host = new MachineHost({
    BNEST_DEPLOY_ROOT: root,
    BNEST_PRODUCTION_ORIGIN: "https://service.example",
    HIPPO_BIN: "/bin/true",
  });
  Object.assign(host, {
    assertReleaseSource: () => {
      // The source check passes: the scenario builds a synthetic revision.
    },
  });
  /** @type {string[][]} */
  const calls = [];
  // The build step fails at pnpm install: the worktree is still removed.
  Object.assign(host, {
    /**
     * @param {string} command
     * @param {readonly string[]} args
     * @returns {string}
     */
    run: (command, args) => {
      calls.push([command, ...args]);
      return "";
    },
  });
  Object.assign(host, {
    deployment: () => {
      throw new Error("pnpm install failed");
    },
  });
  /** @type {string[]} */
  const evidenceIds = [];
  await assert.rejects(
    host.build(revision, evidenceIds),
    /pnpm install failed/u,
  );
  assert.equal(calls.at(0)?.[0], "git");
  assert.deepEqual(calls[0]?.slice(1, 1 + worktreeAdd.length), worktreeAdd);
  assert.equal(
    calls.at(0)?.[4]?.startsWith(`${tmpdir()}/bnest-release-`),
    true,
  );
  assert.equal(calls.at(0)?.[5], revision);
  assert.deepEqual(
    calls.at(-1)?.slice(0, worktreeRemove.length),
    worktreeRemove,
  );
  assert.equal(calls.at(-1)?.[4], calls.at(0)?.[4]);
  return { calls, evidenceIds, host };
}

/**
 * The build step succeeds: add and remove bracket the same worktree.
 * @param {import("./release.mjs").MachineHost} host
 * @param {string} root
 * @param {string[][]} calls
 * @param {string[]} evidenceIds
 */
async function successfulBuildScenario(host, root, calls, evidenceIds) {
  // The build step succeeds: add and remove bracket the same worktree.
  /** @type {string[][]} */
  const success = [];
  Object.assign(host, {
    /**
     * @param {string} command
     * @param {readonly string[]} args
     * @returns {string}
     */
    run: (command, args) => {
      success.push([command, ...args]);
      return "";
    },
  });
  Object.assign(host, {
    deployment: () => ({ status: 0, stdout: `${revision}\n` }),
  });
  mkdirSync(path.join(root, "releases", revision), { recursive: true });
  try {
    await host.build(revision, evidenceIds);
  } catch (error) {
    assert.match(
      failure(error).message,
      /audit|artifact|ebin|does not exist|unreadable/u,
    );
  }
  assert.equal(success.at(0)?.[0], "git");
  assert.deepEqual(success[0]?.slice(1, 1 + worktreeAdd.length), worktreeAdd);
  assert.deepEqual(
    success.at(-1)?.slice(0, worktreeRemove.length),
    worktreeRemove,
  );
  assert.equal(success.at(-1)?.[4], success.at(0)?.[4]);
  // A failed build leaves no worktree behind under the temp directory.
  assert.equal(
    success.at(0)?.[4] === calls.at(0)?.[4],
    false,
    "each build uses a fresh worktree directory",
  );
}

/**
 * The release builds in a detached worktree and removes it afterwards, also when the build fails.
 * @param {string} root
 */
async function worktreeScenario(root) {
  const { host, calls, evidenceIds } = await failedBuildScenario(root);
  await successfulBuildScenario(host, root, calls, evidenceIds);
}

// BN-REL-13: the release builds in a detached worktree and removes it
// afterwards, also when the build fails. MachineHost.build records git
// worktree add, the build, and worktree remove with a run double; remove
// still runs when the build double throws.
// @scenario specs/apps/bnest/web-be/behaviours/release_and_deploy.feature: The release builds in a detached worktree and removes it afterwards, also when the build fails
await test("release: the build runs in a detached worktree and removes it afterwards", async () => {
  const root = deploymentTempRoot("rel-worktree");
  try {
    await worktreeScenario(root);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

// The worktree add call carries the deployment marker. Git runs the new worktree's post-checkout hook with the environment of
// the git process, so the marker is what keeps the local adapter generator out of the release build.
await test("release: the worktree add call carries the deployment worktree variable", async () => {
  const root = deploymentTempRoot("rel-worktree-env");
  /** @type {string | undefined} */
  let worktreeDir;
  try {
    const host = new MachineHost({
      BNEST_DEPLOY_ROOT: root,
      BNEST_PRODUCTION_ORIGIN: "https://service.example",
      HIPPO_BIN: "/bin/true",
    });
    Object.assign(host, {
      assertReleaseSource: () => {
        // The source check passes: the scenario builds a synthetic revision.
      },
    });
    /** @type {{ args: readonly string[], env: Record<string, string | undefined> | undefined }[]} */
    const runs = [];
    Object.assign(host, {
      deployment: () => {
        throw new Error("pnpm install failed");
      },
      /**
       * @param {string} _command
       * @param {readonly string[]} args
       * @param {{ env?: Record<string, string | undefined> }} [options]
       * @returns {string}
       */
      run: (_command, args, options = {}) => {
        runs.push({ args, env: options.env });
        return "";
      },
    });
    await assert.rejects(host.build(revision, []), /pnpm install failed/u);
    const [add] = runs;
    assert.ok(add, "the build runs git worktree add first");
    assert.deepEqual(add.args.slice(0, worktreeAdd.length), worktreeAdd);
    // The worktree path is the first argument after the add flags.
    [worktreeDir] = add.args.slice(worktreeAdd.length);
    assert.ok(worktreeDir, "the worktree add call names a worktree path");
    assert.deepEqual(add.env, {
      ...host.environment,
      BNEST_DEPLOY_WORKTREE: worktreeDir,
    });
  } finally {
    if (worktreeDir !== undefined) {
      rmSync(worktreeDir, { force: true, recursive: true });
    }
    rmSync(root, { force: true, recursive: true });
  }
});

/**
 * A temp git repository proves the worktree list afterwards equals the list before, while the real build fails fast at pnpm install inside the worktree.
 * @param {string} container
 * @param {string} repo
 * @param {(...args: readonly string[]) => import("node:child_process").SpawnSyncReturns<string>} git
 * @param {string} head
 * @param {string} before
 */
function worktreeIntegrationScenario(container, repo, git, head, before) {
  // Everything runs for real except the checkout hygiene check (the temp
  // repo is not origin/main) and the git working directory, which the
  // double retargets from the tool checkout to the temp repo. pnpm install then
  // fails fast on the lockless package.json, and the worktree is removed.
  const script = `
const { MachineHost } = await import(${JSON.stringify(fileURLToPath(new URL("release.mjs", import.meta.url)))});
const host = new MachineHost({
BNEST_DEPLOY_ROOT: ${JSON.stringify(path.join(container, "deploy"))},
BNEST_PRODUCTION_ORIGIN: "https://service.example",
HIPPO_BIN: "/bin/true",
});
Object.assign(host, { assertReleaseSource: () => {} });
/** @type {string[][]} */
  const calls = [];
const realRun = host.run.bind(host);
Object.assign(host, {
run: (command, args = [], options = {}) => {
  calls.push([command, ...args]);
  if (command === "git") return realRun(command, args, { ...options, cwd: ${JSON.stringify(repo)} });
  return realRun(command, args, options);
},
});
try {
await host.build(${JSON.stringify(head)}, []);
process.stdout.write("BUILD-STATUS: unexpected-pass\\n");
} catch (error) {
process.stdout.write("BUILD-STATUS: failed\\n");
}
process.stdout.write("CALLS: " + JSON.stringify(calls.map(([command, ...rest]) => [command, ...rest.slice(0, 2)])) + "\\n");
`;
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "--eval", script],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        BNEST_DEPLOY_ROOT: path.join(container, "deploy"),
      },
      timeout: 120_000,
    },
  );
  assert.match(result.stdout, /BUILD-STATUS: failed/u);
  assert.match(result.stdout, /"git","worktree","add"/u);
  assert.match(result.stdout, /"node".*"release:build"/u);
  assert.match(result.stdout, /"git","worktree","remove"/u);
  assert.equal(git("worktree", "list").stdout, before);
}

// BN-REL-13 integration: a temp git repository proves the worktree list
// afterwards equals the list before, while the real build fails fast at
// pnpm install inside the worktree.
// @scenario specs/apps/bnest/web-be/behaviours/release_and_deploy.feature: The release builds in a detached worktree and removes it afterwards, also when the build fails
await test("release integration: the build uses a detached worktree and removes it", () => {
  const container = deploymentTempRoot("rel-worktree-int");
  const repo = path.join(container, "repo");
  mkdirSync(repo, { recursive: true });
  /** @type {(...args: readonly string[]) => import("node:child_process").SpawnSyncReturns<string>} */
  const git = (...args) =>
    spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], {
      cwd: repo,
      encoding: "utf8",
    });
  assert.equal(git("init", "--quiet").status, 0);
  writeFileSync(
    path.join(repo, "package.json"),
    `${JSON.stringify({ name: "wt", version: "0.0.0" })}\n`,
  );
  assert.equal(git("add", ".").status, 0);
  assert.equal(git("commit", "--quiet", "-m", "init").status, 0);
  const head = git("rev-parse", "HEAD").stdout.trim();
  const before = git("worktree", "list").stdout;
  try {
    worktreeIntegrationScenario(container, repo, git, head, before);
  } finally {
    rmSync(container, { force: true, recursive: true });
  }
});

// Real git: the post-checkout hook of the build worktree sees the deployment marker, so the adapter generator exits early
// there. The build itself fails fast at pnpm install, and the hook has already run by then.
// @scenario specs/apps/bnest/web-be/behaviours/release_and_deploy.feature: The release builds in a detached worktree and removes it afterwards, also when the build fails
await test("release integration: the build worktree's post-checkout hook sees the deployment marker", () => {
  const container = deploymentTempRoot("rel-worktree-hook");
  const repo = path.join(container, "repo");
  const hookLog = path.join(container, "hook.log");
  mkdirSync(repo, { recursive: true });
  /** @type {(...args: readonly string[]) => import("node:child_process").SpawnSyncReturns<string>} */
  const git = (...args) =>
    spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], {
      cwd: repo,
      encoding: "utf8",
    });
  try {
    assert.equal(git("init", "--quiet").status, 0);
    writeFileSync(
      path.join(repo, "package.json"),
      `${JSON.stringify({ name: "wt", version: "0.0.0" })}\n`,
    );
    assert.equal(git("add", ".").status, 0);
    assert.equal(git("commit", "--quiet", "-m", "init").status, 0);
    const head = git("rev-parse", "HEAD").stdout.trim();
    // The hook writes the marker it sees to a log that the test reads back.
    writeFileSync(
      path.join(repo, ".git", "hooks", "post-checkout"),
      [
        "#!/bin/sh",
        `printf '%s\\n' "\${BNEST_DEPLOY_WORKTREE-unset}" > ${JSON.stringify(hookLog)}`,
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    const script = `
const { MachineHost } = await import(${JSON.stringify(fileURLToPath(new URL("release.mjs", import.meta.url)))});
const host = new MachineHost({
BNEST_DEPLOY_ROOT: ${JSON.stringify(path.join(container, "deploy"))},
BNEST_PRODUCTION_ORIGIN: "https://service.example",
HIPPO_BIN: "/bin/true",
});
Object.assign(host, { assertReleaseSource: () => {} });
const realRun = host.run.bind(host);
Object.assign(host, {
run: (command, args = [], options = {}) =>
  realRun(command, args, command === "git" ? { ...options, cwd: ${JSON.stringify(repo)} } : options),
});
try {
await host.build(${JSON.stringify(head)}, []);
} catch {
// The build fails at pnpm install; the hook has already run during worktree add.
}
`;
    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "--eval", script],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          BNEST_DEPLOY_ROOT: path.join(container, "deploy"),
        },
        timeout: 120_000,
      },
    );
    assert.equal(result.status, 0, result.stderr);
    const seen = readFileSync(hookLog, "utf8").trim();
    assert.match(
      seen,
      /bnest-release-/u,
      "the hook must see the build worktree path, not unset",
    );
  } finally {
    rmSync(container, { force: true, recursive: true });
  }
});
