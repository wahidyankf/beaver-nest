import test, { beforeEach } from "node:test";

import assert from "node:assert/strict";

import { join } from "node:path";

import { fileURLToPath } from "node:url";

import { spawnSync } from "node:child_process";

import {
  deploymentTempRoot,
  deploymentSecrets,
  completeDeployEnv,
} from "./release-test-support-03.mjs";

import { revision } from "./release-test-support-01.mjs";
import { systemdLog } from "./release-test-support-05.mjs";

import { rmSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

// BN-REL-06 integration: migrate and converge run against a fake
// bin/bnest_app in a temp release that records its argv and environment.
// (A real build is pnpm install plus mix release of the whole application.)
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: release:build, release:migrate, and release:converge each run one step against the immutable artifact
// oxlint-disable-next-line eslint/max-lines-per-function -- one integration scenario runs real child processes and checks the state each step leaves, so the sequence stays in one body
test("deployment integration: migrate and converge run the artifact binary with the production environment", () => {
  const root = deploymentTempRoot("deploy-migrate-int");
  const home = deploymentTempRoot("deploy-migrate-home");
  try {
    const release = join(root, "releases", revision);
    mkdirSync(join(release, "bin"), { recursive: true });
    const argvLog = join(root, "argv.log");
    const envLog = join(root, "env.log");
    writeFileSync(
      join(release, "bin", "bnest_app"),
      `#!/bin/sh\necho "$@" > "${argvLog}"\nenv > "${envLog}"\nexit 0\n`,
      { mode: 0o755 },
    );
    const secrets = deploymentSecrets(root);
    const env = {
      ...process.env,
      HOME: home,
      BNEST_DEPLOY_ROOT: root,
      ...completeDeployEnv(root, secrets),
    };
    /** @type {[string, string][]} */
    const table3 = [
      ["release:migrate", "PersistentSchedules.apply_and_verify!"],
      ["release:converge", "FamilyChat.converge_after_drain!"],
    ];
    for (const [command, fragment] of table3) {
      const result = spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL("./deployment.mjs", import.meta.url)),
          command,
          "--revision",
          revision,
        ],
        { encoding: "utf8", env },
      );
      assert.equal(result.status, 0, result.stderr);
      assert.match(readFileSync(argvLog, "utf8"), new RegExp(fragment, "u"));
      const recorded = readFileSync(envLog, "utf8");
      for (const line of [
        "BNEST_STABLE=true",
        "BNEST_COOKIE_SECURE=true",
        "RELEASE_DISTRIBUTION=none",
        "RELEASE_COOKIE=synthetic-cookie",
        "SECRET_KEY_BASE=synthetic-secret",
        "PHX_HOST=service.example",
      ])
        assert.ok(
          recorded.split("\n").includes(line),
          `${command} env carries ${line}`,
        );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});
