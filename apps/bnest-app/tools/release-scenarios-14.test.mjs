import test, { beforeEach } from "node:test";

import assert from "node:assert/strict";

import { requiredPath, requiredOrigin } from "./release.mjs";

import { worktreeRoot, readRepoJson } from "./release-test-support-02.mjs";

import { join } from "node:path";

import { fileURLToPath } from "node:url";

import { spawnSync } from "node:child_process";

import { deploymentTempRoot } from "./release-test-support-03.mjs";

import { revision } from "./release-test-support-01.mjs";
import { systemdLog } from "./release-test-support-05.mjs";

// oxlint-disable import/max-dependencies -- the scenario composes several doubles, and one import per double keeps each seam visible
import {
  readdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
  mkdtempSync,
} from "node:fs";
// oxlint-enable import/max-dependencies

import { tmpdir } from "node:os";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

// BN-REL-12: a deploy root inside the repository or a production origin that
// is not a bare HTTPS origin is refused. The pure checks are requiredPath and
// requiredOrigin over an environment double; under release:run the same
// causes give a JSON result with outcome failed and errorCategory
// configuration.
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: A deploy root inside the repository or a production origin that is not a bare HTTPS origin is refused
// oxlint-disable-next-line eslint/max-lines-per-function -- the refusal table pairs each bad input with its message, and both tables are checked in one body
test("deployment: a bad deploy root or production origin is refused", () => {
  assert.equal(
    requiredPath(
      { BNEST_DEPLOY_ROOT: "/tmp/bnest-deploy" },
      "BNEST_DEPLOY_ROOT",
    ),
    "/tmp/bnest-deploy",
  );
  /** @type {[Record<string, string | undefined>, string][]} */
  const table1 = [
    [{}, "BNEST_DEPLOY_ROOT is required"],
    [
      { BNEST_DEPLOY_ROOT: worktreeRoot },
      "BNEST_DEPLOY_ROOT must be outside the repository",
    ],
    [
      { BNEST_DEPLOY_ROOT: join(worktreeRoot, "apps") },
      "BNEST_DEPLOY_ROOT must be outside the repository",
    ],
  ];
  for (const [environment, message] of table1)
    assert.throws(
      () => requiredPath(environment, "BNEST_DEPLOY_ROOT"),
      new RegExp(`${message}`, "u"),
    );
  assert.equal(
    requiredOrigin(
      { BNEST_PRODUCTION_ORIGIN: "https://service.example" },
      "BNEST_PRODUCTION_ORIGIN",
    ),
    "https://service.example",
  );
  /** @type {[string | undefined, string][]} */
  const table2 = [
    [undefined, "BNEST_PRODUCTION_ORIGIN is required"],
    ["http://service.example", "Production origin must be a bare HTTPS origin"],
    [
      "https://service.example/path",
      "Production origin must be a bare HTTPS origin",
    ],
    [
      "https://user@service.example",
      "Production origin must be a bare HTTPS origin",
    ],
    [
      "https://service.example/?query=1",
      "Production origin must be a bare HTTPS origin",
    ],
    [
      "https://service.example/#fragment",
      "Production origin must be a bare HTTPS origin",
    ],
  ];
  for (const [value, message] of table2)
    assert.throws(
      () =>
        requiredOrigin(
          value === undefined ? {} : { BNEST_PRODUCTION_ORIGIN: value },
          "BNEST_PRODUCTION_ORIGIN",
        ),
      new RegExp(`BNEST_PRODUCTION_ORIGIN: ${message}`, "u"),
    );
});

// BN-REL-12 integration: child processes for deployment.mjs and release.mjs;
// the checks run before any host call.
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: A deploy root inside the repository or a production origin that is not a bare HTTPS origin is refused
// oxlint-disable-next-line eslint/max-lines-per-function -- one integration scenario runs real child processes and checks the state each step leaves, so the sequence stays in one body
test("deployment integration: a bad deploy root or production origin is refused", () => {
  const deployment = fileURLToPath(
    new URL("./deployment.mjs", import.meta.url),
  );
  const release = fileURLToPath(new URL("./release.mjs", import.meta.url));

  // A deploy root inside the checkout stops both tools before anything else.
  for (const tool of [deployment, release]) {
    const result = spawnSync(process.execPath, [tool, "proxy:status"], {
      encoding: "utf8",
      env: { ...process.env, BNEST_DEPLOY_ROOT: join(worktreeRoot, "apps") },
    });
    assert.notEqual(result.status, 0);
    if (tool === deployment)
      assert.match(
        result.stderr,
        /BNEST_DEPLOY_ROOT must be outside the repository working tree\./u,
      );
    else {
      assert.equal(JSON.parse(result.stdout).outcome, "failed");
      assert.equal(JSON.parse(result.stdout).errorCategory, "configuration");
    }
  }

  // A missing deploy root stops both tools before anything else.
  for (const tool of [deployment, release]) {
    const environment = { ...process.env };
    delete environment["BNEST_DEPLOY_ROOT"];
    const result = spawnSync(process.execPath, [tool, "proxy:status"], {
      encoding: "utf8",
      env: environment,
    });
    assert.notEqual(result.status, 0);
    if (tool === deployment)
      assert.match(
        result.stderr,
        /BNEST_DEPLOY_ROOT must point to machine-local deployment state\./u,
      );
    else {
      assert.equal(JSON.parse(result.stdout).outcome, "failed");
      assert.equal(JSON.parse(result.stdout).errorCategory, "configuration");
    }
  }

  // A production origin that is not a bare HTTPS origin stops the release
  // before any host call.
  {
    const root = deploymentTempRoot("deploy-origin-int");
    const result = spawnSync(
      process.execPath,
      [release, "--revision", revision],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          BNEST_DEPLOY_ROOT: root,
          BNEST_PRODUCTION_ORIGIN: "http://service.example",
        },
      },
    );
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stdout).outcome, "failed");
    assert.equal(JSON.parse(result.stdout).errorCategory, "configuration");
    assert.deepEqual(readdirSync(root, { recursive: true }), []);
    rmSync(root, { recursive: true, force: true });
  }
});

// BN-CLI-04: the tailnet commands drive Tailscale Serve for the Caddy port.
// @scenario specs/apps/bnest/app-be/behaviours/development_commands.feature: The tailnet commands drive Tailscale Serve for the Caddy port
test("development commands: the tailnet commands drive Tailscale Serve for the Caddy port", () => {
  const targets = readRepoJson("apps/bnest-app/project.json").targets;
  assert.deepEqual(
    {
      "tailnet:up": targets["tailnet:up"].command,
      "tailnet:status": targets["tailnet:status"].command,
      "tailnet:down": targets["tailnet:down"].command,
    },
    {
      "tailnet:up": "tailscale serve --bg --yes --https=443 --set-path=/ 4100",
      "tailnet:status": "tailscale serve status",
      "tailnet:down": "tailscale serve --https=443 --set-path=/ off",
    },
  );
});

// BN-CLI-04 integration: each target runs with a tailscale double on PATH
// that records its argv and exits 0 or 1; the target's exit status equals the
// double's.
// @scenario specs/apps/bnest/app-be/behaviours/development_commands.feature: The tailnet commands drive Tailscale Serve for the Caddy port
test("development commands integration: tailnet targets propagate the tailscale double status", () => {
  const bin = mkdtempSync(join(tmpdir(), "bnest-tailnet-bin-"));
  const argvLog = join(bin, "tailscale-argv.log");
  const targets = readRepoJson("apps/bnest-app/project.json").targets;
  try {
    /** @type {[string, string][]} */
    const table4 = [
      [
        targets["tailnet:up"].command,
        "serve --bg --yes --https=443 --set-path=/ 4100",
      ],
      [targets["tailnet:status"].command, "serve status"],
      [targets["tailnet:down"].command, "serve --https=443 --set-path=/ off"],
    ];
    for (const [command, recorded] of table4) {
      for (const status of [0, 1]) {
        writeFileSync(
          join(bin, "tailscale"),
          `#!/bin/sh\necho "$@" > "${argvLog}"\nexit ${status}\n`,
          { mode: 0o755 },
        );
        const result = spawnSync("sh", ["-c", command], {
          encoding: "utf8",
          env: { ...process.env, PATH: `${bin}:${process.env["PATH"]}` },
        });
        assert.equal(result.status, status, `${command} exits ${status}`);
        assert.equal(readFileSync(argvLog, "utf8").trim(), recorded);
      }
    }
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});
