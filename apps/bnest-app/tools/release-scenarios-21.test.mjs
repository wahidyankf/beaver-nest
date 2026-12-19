import test, { beforeEach } from "node:test";
import {
  deploymentTempRoot,
  makeDeploymentPaths,
  recordingService,
  completeDeployEnv,
  deploymentSecrets,
  captureStderr,
  expectDeploymentFailure,
} from "./release-test-support-03.mjs";
import assert from "node:assert/strict";
import { systemdLog } from "./release-test-support-05.mjs";
import {
  mkdirSync,
  rmSync,
  writeFileSync,
  existsSync,
  readdirSync,
} from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createDeploymentTool } from "./release-test-support-02.mjs";
import { withEnvironment } from "./release-test-support-06.mjs";
// oxlint-disable-next-line import/max-dependencies -- the scenario composes several doubles, and one import per double keeps each seam visible
import { failure } from "./release-test-values.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

// BN-REL-15: the release tool picks the service manager for the platform and
// stops on any other platform. darwin uses launchd, linux uses systemd;
// win32 and freebsd stop with the fixed line and exit 1 before any command
// runs or any file is written.
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: The release tool picks the service manager for the platform and stops on any other platform
await test("deployment: the release tool picks the service manager for the platform", async () => {
  const { serviceAdapter } = await import("./service-adapter.mjs");
  assert.equal(serviceAdapter("darwin"), await import("./launchd.mjs"));
  assert.equal(serviceAdapter("linux"), await import("./systemd.mjs"));
  for (const platform of ["win32", "freebsd"]) {
    assert.throws(
      () => serviceAdapter(platform),
      (error) =>
        failure(error).message ===
        `unsupported platform "${platform}": the release tool supports darwin (launchd) and linux (systemd) only.`,
    );
  }
});

// BN-REL-15 integration, host platform row: the tool proceeds past the
// platform check on this host. (The other platforms cannot be observed from
// this host without injecting code, so the launchd and systemd rows above
// are the proof there.)
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: The release tool picks the service manager for the platform and stops on any other platform
await test("deployment integration: the release tool accepts the host platform", () => {
  const root = deploymentTempRoot("deploy-platform-int");
  const bin = path.join(root, "bin");
  const callLog = path.join(root, "service-calls.log");
  mkdirSync(bin, { recursive: true });
  // `curl` reports no listener. A real Caddy, launchctl, systemctl or brew call is recorded and fails.
  writeFileSync(path.join(bin, "curl"), "#!/bin/sh\necho 000\nexit 7\n", {
    mode: 0o755,
  });
  for (const name of ["caddy", "launchctl", "systemctl", "brew"]) {
    writeFileSync(
      path.join(bin, name),
      `#!/bin/sh\necho "${name} $@" >> "${callLog}"\nexit 1\n`,
      { mode: 0o755 },
    );
  }
  try {
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("deployment.mjs", import.meta.url)),
        "proxy:status",
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          BNEST_DEPLOY_ROOT: root,
          HOME: root,
          PATH: `${bin}:${process.env["PATH"]}`,
        },
      },
    );
    assert.doesNotMatch(result.stderr, /unsupported platform/u);
    assert.ok(JSON.parse(result.stdout));
    assert.equal(
      existsSync(callLog),
      false,
      "no real service manager or proxy was reached",
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

// BN-REL-11: a missing revision or an unknown deployment command is refused.
// Each prints bnest deployment: <message> on stderr and exits 1 with no side
// effect, through the exported dispatcher.
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: A missing revision or an unknown deployment command is refused
await test("deployment: a missing revision or an unknown deployment command is refused", async () => {
  /** @type {[string[], string][]} */
  const table1 = [
    [
      ["deploy:prepare", "--slot", "blue"],
      "--revision is required; run release:build first.",
    ],
    [["release:migrate"], "--revision is required; run release:build first."],
    [["release:converge"], "--revision is required; run release:build first."],
    [["deploy:unknown"], "Unknown deployment command: deploy:unknown"],
    [[], "Unknown deployment command: (missing)"],
  ];
  for (const [args, message] of table1) {
    const root = deploymentTempRoot("deploy-dispatch");
    const tool = createDeploymentTool({
      commandArguments: args,
      deploymentRoot: root,
      paths: makeDeploymentPaths(root),
      run: () => ({ status: 0, stdout: "" }),
      service: recordingService([]),
    });
    // oxlint-disable-next-line eslint/no-await-in-loop -- withEnvironment swaps process.env, so each case must run alone
    const stderr = await withEnvironment(
      completeDeployEnv(root, deploymentSecrets(root)),
      () =>
        captureStderr(() =>
          expectDeploymentFailure(() => tool.dispatch(args[0])),
        ),
    );
    assert.equal(stderr, `bnest deployment: ${message}\n`);
    assert.equal(existsSync(path.join(root, "state.json")), false);
    assert.equal(existsSync(path.join(root, "caddy", "Caddyfile")), false);
    assert.deepEqual(readdirSync(path.join(root, "slots")), []);
    rmSync(root, { force: true, recursive: true });
  }
});

// BN-REL-11 integration: the same refusals as child processes with a temp
// deploy root.
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: A missing revision or an unknown deployment command is refused
await test("deployment integration: a missing revision or an unknown deployment command is refused", () => {
  const deployment = fileURLToPath(new URL("deployment.mjs", import.meta.url));
  /** @type {[string[], string][]} */
  const table2 = [
    [
      ["deploy:prepare", "--slot", "blue"],
      "--revision is required; run release:build first.",
    ],
    [["release:migrate"], "--revision is required; run release:build first."],
    [["release:converge"], "--revision is required; run release:build first."],
    [["deploy:unknown"], "Unknown deployment command: deploy:unknown"],
    [[], "Unknown deployment command: (missing)"],
  ];
  for (const [args, message] of table2) {
    const root = deploymentTempRoot("deploy-dispatch-int");
    const result = spawnSync(process.execPath, [deployment, ...args], {
      encoding: "utf8",
      env: { ...process.env, BNEST_DEPLOY_ROOT: root },
    });
    assert.equal(result.status, 1);
    // The refusal line comes first; node then reports the uncaught throw.
    assert.ok(result.stderr.startsWith(`bnest deployment: ${message}\n`));
    assert.deepEqual(readdirSync(root, { recursive: true }), []);
    rmSync(root, { force: true, recursive: true });
  }
});
