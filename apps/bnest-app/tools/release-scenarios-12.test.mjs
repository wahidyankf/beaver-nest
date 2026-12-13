import test, { beforeEach } from "node:test";

import {
  deploymentTempRoot,
  hostServiceDoubles,
  makeDeploymentPaths,
  recordingService,
} from "./release-test-support-03.mjs";

import { join } from "node:path";

import {
  mkdirSync,
  writeFileSync,
  rmSync,
  mkdtempSync,
  readFileSync,
} from "node:fs";

import { revision } from "./release-test-support-01.mjs";
import { systemdLog } from "./release-test-support-05.mjs";

import { fileURLToPath } from "node:url";

import { spawnSync } from "node:child_process";

import assert from "node:assert/strict";

import {
  createDeploymentTool,
  systemctlCalls,
} from "./release-test-support-02.mjs";
// oxlint-disable import/max-dependencies -- the scenario composes several doubles, and one import per double keeps each seam visible
import {
  withEnvironment,
  systemdEnvironment,
} from "./release-test-support-06.mjs";
// oxlint-enable import/max-dependencies

import { tmpdir } from "node:os";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

// BN-REL-09 integration: rollback with and without a previous slot.
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: deploy:rollback returns traffic to the previous slot or refuses
// oxlint-disable-next-line eslint/max-lines-per-function -- one integration scenario runs real child processes and checks the state each step leaves, so the sequence stays in one body
test("deployment integration: rollback returns traffic to the previous slot or refuses", () => {
  const root = deploymentTempRoot("deploy-rollback-int");
  const home = deploymentTempRoot("deploy-rollback-home");
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(bin, "curl"),
    `#!/bin/sh\ncase " $* " in\n  *" -w "*) printf '200' ;;\n  *) printf 'HTTP/1.1 200 OK\\r\\nx-bnest-revision: ${revision}\\r\\n' ;;\nesac\n`,
    { mode: 0o755 },
  );
  try {
    const caddyHome = join(home, ".local", "bin");
    mkdirSync(caddyHome, { recursive: true });
    writeFileSync(join(caddyHome, "caddy"), "#!/bin/sh\nexit 0\n", {
      mode: 0o755,
    });
    hostServiceDoubles(bin, root);
    mkdirSync(join(root, "caddy"), { recursive: true });
    mkdirSync(join(root, "slots"), { recursive: true });
    writeFileSync(
      join(root, "state.json"),
      `${JSON.stringify({ activeSlot: "green", activeRevision: "new", previousSlot: "blue", previousRevision: revision, healthChecked: true })}\n`,
    );
    writeFileSync(
      join(root, "slots", "blue.json"),
      `${JSON.stringify({ revision })}\n`,
    );
    const deployment = fileURLToPath(
      new URL("./deployment.mjs", import.meta.url),
    );
    const env = {
      ...process.env,
      HOME: home,
      BNEST_DEPLOY_ROOT: root,
      PATH: `${bin}:${process.env["PATH"]}`,
    };
    const rolled = spawnSync(
      process.execPath,
      [deployment, "deploy:rollback"],
      {
        encoding: "utf8",
        env,
      },
    );
    assert.equal(rolled.status, 0, rolled.stderr);
    assert.equal(JSON.parse(rolled.stdout).activeSlot, "blue");

    writeFileSync(
      join(root, "state.json"),
      `${JSON.stringify({ activeSlot: "blue", activeRevision: revision, healthChecked: false })}\n`,
    );
    const refused = spawnSync(
      process.execPath,
      [deployment, "deploy:rollback"],
      {
        encoding: "utf8",
        env,
      },
    );
    assert.notEqual(refused.status, 0);
    assert.match(
      refused.stderr,
      /No previous slot is available for rollback\./u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

// BN-REL-10: deploy:retire stops a slot through the platform service adapter
// and refuses the active slot. Linux stops the unit with systemctl --user;
// darwin boots it out with launchctl; the active slot is refused.
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: deploy:retire stops a slot through the platform service adapter and refuses the active slot
// oxlint-disable-next-line eslint/max-lines-per-function -- the adapter cases share one environment setup, so they stay in one body
test("deployment: retire stops a slot through the platform service adapter and refuses the active slot", async () => {
  // The command reaches the adapter's retireSlot for the named slot.
  {
    /** @type {(string | unknown[])[]} */
    const serviceCalls = [];
    const root = deploymentTempRoot("deploy-retire-cmd");
    const tool = createDeploymentTool({
      commandArguments: ["deploy:retire", "--slot", "green"],
      paths: makeDeploymentPaths(root),
      deploymentRoot: root,
      service: recordingService(serviceCalls),
      run: () => ({ status: 0, stdout: "" }),
    });
    tool.dispatch("deploy:retire");
    assert.deepEqual(serviceCalls, [["retire-slot", "green"]]);
    rmSync(root, { recursive: true, force: true });
  }

  // The real adapters refuse the active slot and stop any other one: linux
  // through systemctl --user disable --now, darwin through launchctl bootout.
  // The shared systemd fixture has no state file, so the default blue slot is
  // active for every adapter under test.
  await withEnvironment(systemdEnvironment(), async () => {
    const { retireSlot: linuxRetire } = await import("./systemd.mjs");
    const savedExitCode = process.exitCode;
    try {
      assert.throws(
        () => linuxRetire("blue"),
        /Refuse to retire the active slot/u,
      );
    } finally {
      process.exitCode = savedExitCode;
    }
    linuxRetire("green");
    assert.deepEqual(systemctlCalls(), [
      "--user disable --now bnest-app-green.service",
    ]);

    const launchBin = mkdtempSync(join(tmpdir(), "bnest-launchctl-bin-"));
    const launchLog = join(launchBin, "launchctl.log");
    writeFileSync(
      join(launchBin, "launchctl"),
      `#!/bin/sh\necho "$@" > "${launchLog}"\nexit 0\n`,
      { mode: 0o755 },
    );
    try {
      await withEnvironment(
        { PATH: `${launchBin}:${process.env["PATH"]}` },
        async () => {
          const { retireSlot: darwinRetire } = await import("./launchd.mjs");
          const saved = process.exitCode;
          try {
            assert.throws(
              () => darwinRetire("blue"),
              /Refuse to retire the active slot/u,
            );
          } finally {
            process.exitCode = saved;
          }
          darwinRetire("green");
          assert.match(readFileSync(launchLog, "utf8"), /bootout/u);
        },
      );
    } finally {
      rmSync(launchBin, { recursive: true, force: true });
    }
  });
});

// BN-REL-10 integration: the host's own platform row runs for real with
// systemctl and launchctl doubles on PATH. On this linux host, retiring the
// green slot records the systemd disable call; retiring blue is refused.
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: deploy:retire stops a slot through the platform service adapter and refuses the active slot
// oxlint-disable-next-line eslint/max-lines-per-function -- one integration scenario runs real child processes and checks the state each step leaves, so the sequence stays in one body
test("deployment integration: retire stops a slot through the host service manager", () => {
  const root = deploymentTempRoot("deploy-retire-int");
  const home = deploymentTempRoot("deploy-retire-home");
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  hostServiceDoubles(bin, root);
  try {
    writeFileSync(
      join(root, "state.json"),
      `${JSON.stringify({ activeSlot: "blue", activeRevision: revision, healthChecked: false })}\n`,
    );
    const deployment = fileURLToPath(
      new URL("./deployment.mjs", import.meta.url),
    );
    const env = {
      ...process.env,
      HOME: home,
      BNEST_DEPLOY_ROOT: root,
      PATH: `${bin}:${process.env["PATH"]}`,
    };
    const stopped = spawnSync(
      process.execPath,
      [deployment, "deploy:retire", "--slot", "green"],
      {
        encoding: "utf8",
        env,
      },
    );
    assert.equal(stopped.status, 0, stopped.stderr);
    // The adapter for this host stops the slot: systemctl --user on linux,
    // launchctl bootout on darwin.
    const darwin = process.platform === "darwin";
    const retireLog = join(root, darwin ? "launchctl.log" : "systemctl.log");
    const retireCall = darwin
      ? `bootout gui/${process.getuid?.()}/com.bnest.app.green`
      : "--user disable --now bnest-app-green.service";
    assert.deepEqual(readFileSync(retireLog, "utf8").trim().split("\n"), [
      retireCall,
    ]);
    const refused = spawnSync(
      process.execPath,
      [deployment, "deploy:retire", "--slot", "blue"],
      {
        encoding: "utf8",
        env,
      },
    );
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /Refuse to retire the active slot\./u);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});
