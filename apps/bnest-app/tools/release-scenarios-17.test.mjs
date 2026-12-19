import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readRepoJson, worktreeRoot } from "./release-test-support-02.mjs";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { systemdLog } from "./release-test-support-05.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

// BN-CLI-01 integration: the script runs with a hippo double that execs its
// command, then the endpoint config is read back for the port and loopback
// ip. The fake mix records it received phx.server; the config read-back runs
// the real Mix config for the dev profile under a HIPPO admission.
// @scenario specs/apps/bnest/app-be/behaviours/development_commands.feature: pnpm start serves the development app on its loopback port
// oxlint-disable-next-line eslint/max-lines-per-function -- one integration scenario runs real child processes and checks the state each step leaves, so the sequence stays in one body
test("development commands integration: start serves the app on its loopback port", () => {
  const bin = mkdtempSync(join(tmpdir(), "bnest-start-int-bin-"));
  const hippoLog = join(bin, "hippo-argv.log");
  const mixLog = join(bin, "mix-argv.log");
  writeFileSync(
    join(bin, "hippo"),
    `#!/bin/sh\necho "$@" > "${hippoLog}"\nwhile [ "$1" != "--" ] && [ $# -gt 0 ]; do shift; done\nshift\nexec "$@"\n`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(bin, "mix"),
    `#!/bin/sh\necho "$@" > "${mixLog}"\nexit 0\n`,
    { mode: 0o755 },
  );
  const start = readRepoJson("package.json").scripts.start;
  try {
    for (const [devPort, port] of [
      [undefined, "4020"],
      ["4025", "4025"],
    ]) {
      /** @type {Record<string, string | undefined>} */
      const scriptEnv = {
        ...process.env,
        PATH: `${bin}:${process.env["PATH"]}`,
      };
      if (devPort === undefined) delete scriptEnv["BNEST_DEV_PORT"];
      else scriptEnv["BNEST_DEV_PORT"] = devPort;
      const result = spawnSync(
        "sh",
        ["-c", start.replace("./hippo", join(bin, "hippo"))],
        { cwd: worktreeRoot, encoding: "utf8", env: scriptEnv },
      );
      assert.equal(result.status, 0);
      assert.ok(
        readFileSync(hippoLog, "utf8").includes(`--lease-port ${port}`),
      );
      assert.equal(readFileSync(mixLog, "utf8").trim(), "phx.server");

      const configEnv = { ...process.env };
      if (devPort === undefined) delete configEnv["BNEST_DEV_PORT"];
      else configEnv["BNEST_DEV_PORT"] = devPort;
      // The config read-back leaves the doubles behind and invokes the real
      // Mix through the HIPPO admission used for one-shot runs.
      const config = spawnSync(
        join(worktreeRoot, "hippo"),
        [
          "run",
          "--class",
          "ephemeral",
          "--resource-tier",
          "standard",
          "--disk-path",
          ".",
          "--cwd",
          "apps/bnest-app",
          "--",
          "env",
          `PORT=${port}`,
          "MIX_ENV=dev",
          "mix",
          "run",
          "--no-start",
          "--eval",
          "IO.inspect(Application.get_env(:bnest_app, BnestAppWeb.Endpoint)[:http])",
        ],
        {
          cwd: worktreeRoot,
          encoding: "utf8",
          env: configEnv,
          timeout: 240000,
        },
      );
      assert.equal(config.status, 0, config.stderr);
      assert.match(config.stdout, /ip: \{127, 0, 0, 1\}/u);
      assert.match(config.stdout, new RegExp(`port: ${port}`, "u"));
    }
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});
