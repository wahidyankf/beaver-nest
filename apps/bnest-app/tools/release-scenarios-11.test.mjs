import test, { beforeEach } from "node:test";

import {
  deploymentTempRoot,
  hostServiceDoubles,
  deploymentSecrets,
  completeDeployEnv,
  makeDeploymentPaths,
  recordingService,
  expectDeploymentFailure,
} from "./release-test-support-03.mjs";

import path from "node:path";

import { revision } from "./release-test-support-01.mjs";
import { systemdLog } from "./release-test-support-05.mjs";

import { mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";

import { fileURLToPath } from "node:url";

import { spawnSync } from "node:child_process";

import assert from "node:assert/strict";

import {
  asText,
  failure,
  fieldOf,
  parsedJson,
} from "./release-test-values.mjs";
// oxlint-disable-next-line import/max-dependencies -- the scenario composes several doubles, and one import per double keeps each seam visible
import { createDeploymentTool } from "./release-test-support-02.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

// BN-REL-07 integration: prepare and promote run as child processes with
// caddy, curl and systemctl doubles and a temp deploy root.
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: deploy:prepare and deploy:promote take a blue or green slot
await test("deployment integration: prepare and promote take a blue or green slot", () => {
  const root = deploymentTempRoot("deploy-slot-int");
  const home = deploymentTempRoot("deploy-slot-home");
  const bin = path.join(root, "bin");
  const curlLog = path.join(root, "curl.log");
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    path.join(bin, "curl"),
    `#!/bin/sh\necho "$@" >> "${curlLog}"\ncase " $* " in\n  *" -w "*) printf '200' ;;\n  *) printf 'HTTP/1.1 200 OK\\r\\nx-bnest-revision: ${revision}\\r\\n' ;;\nesac\n`,
    { mode: 0o755 },
  );
  // The systemd adapter resolves Caddy to its install path under the home
  // directory, so the double lives there rather than on PATH.
  const caddyHome = path.join(home, ".local", "bin");
  mkdirSync(caddyHome, { recursive: true });
  writeFileSync(path.join(caddyHome, "caddy"), "#!/bin/sh\nexit 0\n", {
    mode: 0o755,
  });
  hostServiceDoubles(bin, root);
  try {
    const secrets = deploymentSecrets(root);
    mkdirSync(path.join(root, "releases", revision), { recursive: true });
    mkdirSync(path.join(root, "caddy"), { recursive: true });
    const env = {
      ...process.env,
      BNEST_DEPLOY_ROOT: root,
      HOME: home,
      PATH: `${bin}:${process.env["PATH"]}`,
      ...completeDeployEnv(root, secrets),
    };
    const deployment = fileURLToPath(
      new URL("deployment.mjs", import.meta.url),
    );
    const prepare = spawnSync(
      process.execPath,
      [deployment, "deploy:prepare", "--slot", "green", "--revision", revision],
      { encoding: "utf8", env },
    );
    assert.equal(prepare.status, 0, prepare.stderr);
    assert.deepEqual(
      JSON.parse(readFileSync(path.join(root, "slots", "green.json"), "utf8")),
      {
        revision,
      },
    );
    const promote = spawnSync(
      process.execPath,
      [deployment, "deploy:promote", "--slot", "green"],
      { encoding: "utf8", env },
    );
    assert.equal(promote.status, 0, promote.stderr);
    const status = parsedJson(promote.stdout);
    assert.equal(fieldOf(status, "activeSlot"), "green");
    assert.equal(fieldOf(status, "activeRevision"), revision);
  } finally {
    rmSync(root, { force: true, recursive: true });
    rmSync(home, { force: true, recursive: true });
  }
});

/** The slot answers with the revision header at once and the wait proceeds. */
function readyWithinWaitScenario() {
  const root = deploymentTempRoot("deploy-ready");
  const tool = createDeploymentTool({
    commandArguments: [],
    deploymentRoot: root,
    paths: makeDeploymentPaths(root),
    run: () => ({ status: 0, stdout: "" }),
    service: recordingService([]),
    spawnSync: () => ({
      status: 0,
      stdout: `HTTP/1.1 200 OK\r\nx-bnest-revision: ${revision}\r\n`,
    }),
  });
  tool.awaitReady("blue", revision);
  rmSync(root, { force: true, recursive: true });
}

/** The slot answers with the wrong revision, so the wait runs the clock to 60 seconds and fails with the fixed line and exit 1. */
function timeoutWaitScenario() {
  // The virtual clock starts at an arbitrary instant and each sleep moves it
  // half a second; the wait gives up after 60 seconds.
  const startedAt = 1_000_000;
  const sleepStepMs = 500;
  const readinessTimeoutMs = 60_000;
  const root = deploymentTempRoot("deploy-timeout");
  let virtualNow = startedAt;
  let sleeps = 0;
  /** @type {string[]} */
  const curls = [];
  const tool = createDeploymentTool({
    commandArguments: [],
    deploymentRoot: root,
    now: () => virtualNow,
    paths: makeDeploymentPaths(root),
    run: () => ({ status: 0, stdout: "" }),
    service: recordingService([]),
    sleep: () => {
      sleeps += 1;
      virtualNow += sleepStepMs;
    },
    spawnSync: (_command, args) => {
      curls.push(asText(args.at(-1)));
      return {
        status: 0,
        stdout: "HTTP/1.1 200 OK\r\nx-bnest-revision: stale\r\n",
      };
    },
  });
  const error = expectDeploymentFailure(() =>
    tool.awaitReady("green", revision),
  );
  assert.equal(
    failure(error).message,
    "green did not become ready within 60 seconds.",
  );
  assert.ok(virtualNow - startedAt >= readinessTimeoutMs);
  assert.ok(sleeps > 0);
  assert.ok(curls.length > 1);
  assert.ok(curls.every((url) => url === "http://127.0.0.1:4001/health/ready"));
  rmSync(root, { force: true, recursive: true });
}

// BN-REL-08: promotion waits up to 60 seconds for the slot to report its
// revision. awaitReady takes an injected clock and a curl double: the slot
// answers at once and the wait ends, or it never does and the wait fails
// after 60 seconds without touching a real slot.
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: Promotion waits up to 60 seconds for the slot to report its revision
await test("deployment: promotion waits up to 60 seconds for the slot revision", () => {
  // The slot answers with the revision header at once and the wait proceeds.
  readyWithinWaitScenario();

  // The slot answers with the wrong revision, so the wait runs the clock to
  // 60 seconds and fails with the fixed line and exit 1.
  timeoutWaitScenario();
});

// BN-REL-08 integration, ready row: a curl double answers at once and the
// promotion proceeds. (The timeout row has no integration seam that shortens
// a child's clock, so the injected-clock row above is its proof.)
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: Promotion waits up to 60 seconds for the slot to report its revision
await test("deployment integration: promotion proceeds when the slot answers at once", () => {
  const root = deploymentTempRoot("deploy-ready-int");
  const home = deploymentTempRoot("deploy-ready-home");
  const bin = path.join(root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    path.join(bin, "curl"),
    `#!/bin/sh\ncase " $* " in\n  *" -w "*) printf '200' ;;\n  *) printf 'HTTP/1.1 200 OK\\r\\nx-bnest-revision: ${revision}\\r\\n' ;;\nesac\n`,
    { mode: 0o755 },
  );
  try {
    mkdirSync(path.join(root, "releases", revision), { recursive: true });
    mkdirSync(path.join(root, "caddy"), { recursive: true });
    const caddyHome = path.join(home, ".local", "bin");
    mkdirSync(caddyHome, { recursive: true });
    writeFileSync(path.join(caddyHome, "caddy"), "#!/bin/sh\nexit 0\n", {
      mode: 0o755,
    });
    hostServiceDoubles(bin, root);
    const secrets = deploymentSecrets(root);
    const deployment = fileURLToPath(
      new URL("deployment.mjs", import.meta.url),
    );
    const env = {
      ...process.env,
      BNEST_DEPLOY_ROOT: root,
      HOME: home,
      PATH: `${bin}:${process.env["PATH"]}`,
      ...completeDeployEnv(root, secrets),
    };
    const prepare = spawnSync(
      process.execPath,
      [deployment, "deploy:prepare", "--slot", "green", "--revision", revision],
      { encoding: "utf8", env },
    );
    assert.equal(prepare.status, 0, prepare.stderr);
    const promote = spawnSync(
      process.execPath,
      [deployment, "deploy:promote", "--slot", "green"],
      { encoding: "utf8", env },
    );
    assert.equal(promote.status, 0, promote.stderr);
    assert.equal(fieldOf(parsedJson(promote.stdout), "activeSlot"), "green");
  } finally {
    rmSync(root, { force: true, recursive: true });
    rmSync(home, { force: true, recursive: true });
  }
});

/** A previous slot exists and becomes active again. */

/** None exists and the command stops with the fixed line. */
