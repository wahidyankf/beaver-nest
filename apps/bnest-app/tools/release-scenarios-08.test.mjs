import test, { beforeEach } from "node:test";

import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  readdirSync,
} from "node:fs";

import path from "node:path";

import { tmpdir } from "node:os";

import { readRepoJson, worktreeRoot } from "./release-test-support-02.mjs";
import { systemdEnvironment } from "./release-test-support-06.mjs";

import { spawnSync } from "node:child_process";

import assert from "node:assert/strict";

import {
  removedModeMessage,
  deploymentTempRoot,
} from "./release-test-support-03.mjs";

import { fileURLToPath } from "node:url";

// oxlint-disable-next-line import/max-dependencies -- the scenario composes several doubles, and one import per double keeps each seam visible
import { systemdLog } from "./release-test-support-05.mjs";
import { asText, fieldOf, parsedJson, textAt } from "./release-test-values.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

// BN-CLI-02 (+BN-CLI-03): each pnpm test command runs its Nx target under a
// HIPPO admission. The recording ./hippo double captures the whole downstream
// command without executing it; the recording pnpm double proves the e2e chain
// stops after a failing be run through real shell && semantics.
// @scenario specs/apps/bnest/app-be/behaviours/development_commands.feature: Each pnpm test command runs its Nx target under a HIPPO admission
await test("development commands: each pnpm test command runs its Nx target under a HIPPO admission", () => {
  const bin = mkdtempSync(path.join(tmpdir(), "bnest-testadm-bin-"));
  const hippoLog = path.join(bin, "hippo.log");
  writeFileSync(
    path.join(bin, "hippo"),
    `#!/bin/sh\necho "$@" >> "${hippoLog}"\nexit 0\n`,
    { mode: 0o755 },
  );
  const pnpmLog = path.join(bin, "pnpm.log");
  writeFileSync(
    path.join(bin, "pnpm"),
    `#!/bin/sh\necho "$@" >> "${pnpmLog}"\nexit 0\n`,
    { mode: 0o755 },
  );
  const scripts = fieldOf(readRepoJson("package.json"), "scripts");
  const hippoCases = [
    ["test", "ephemeral", "standard", "bnest-app", "test:unit"],
    ["test:live", "ephemeral", "standard", "bnest-app", "test:live"],
    ["test:e2e:be", "ephemeral", "standard", "bnest-app-be-e2e", "test:e2e"],
    ["test:e2e:fe", "ephemeral", "heavy", "bnest-app-fe-e2e", "test:e2e"],
  ];
  try {
    for (const [script, admission, tier, project, target] of hippoCases) {
      writeFileSync(hippoLog, "");
      const result = spawnSync(
        "sh",
        [
          "-c",
          textAt(scripts, asText(script)).replace(
            "./hippo",
            path.join(bin, "hippo"),
          ),
        ],
        {
          cwd: worktreeRoot,
          encoding: "utf8",
          env: { ...process.env, PATH: `${bin}:${process.env["PATH"]}` },
        },
      );
      assert.equal(result.status, 0, textAt(scripts, asText(script)));
      const argv = readFileSync(hippoLog, "utf8");
      for (const flag of [
        "run",
        `--class ${admission}`,
        `--resource-tier ${tier}`,
        "--disk-path .",
        "nx",
        `-p ${project}`,
        `-t ${target}`,
      ]) {
        assert.ok(argv.includes(flag), `${script} admits ${flag}`);
      }
    }

    // The e2e chain runs be then fe and stops after a failing be run.
    writeFileSync(
      path.join(bin, "pnpm"),
      `#!/bin/sh\necho "$@" >> "${pnpmLog}"\nif [ "$2" = "test:e2e:be" ] && [ -n "$FAIL_PNPM_BE" ]; then exit 1; fi\nexit 0\n`,
      { mode: 0o755 },
    );
    writeFileSync(pnpmLog, "");
    const chained = spawnSync("sh", ["-c", textAt(scripts, "test:e2e")], {
      cwd: worktreeRoot,
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env["PATH"]}` },
    });
    assert.equal(chained.status, 0);
    assert.deepEqual(readFileSync(pnpmLog, "utf8").trim().split("\n"), [
      "run test:e2e:be",
      "run test:e2e:fe",
    ]);
    writeFileSync(pnpmLog, "");
    const failing = spawnSync("sh", ["-c", textAt(scripts, "test:e2e")], {
      cwd: worktreeRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        FAIL_PNPM_BE: "1",
        PATH: `${bin}:${process.env["PATH"]}`,
      },
    });
    assert.notEqual(failing.status, 0);
    assert.deepEqual(readFileSync(pnpmLog, "utf8").trim().split("\n"), [
      "run test:e2e:be",
    ]);
  } finally {
    rmSync(bin, { force: true, recursive: true });
  }
});

await test("the BE model mirrors the spec's removed-mode refusal and the = form", () => {
  const modelSource = readFileSync(
    new URL("../test/behaviour/release_and_deploy_model.ex", import.meta.url),
    "utf8",
  );
  assert.ok(
    modelSource.includes(removedModeMessage()),
    "the BE model states the spec's refusal text",
  );
  assert.match(
    modelSource,
    /starts_with\?\([^,]+, "--mode="\)/u,
    "the BE model refuses every --mode= value",
  );
});

// BN-REL-04 integration: node tools/release.mjs --mode (or --mode=<value>), with any value, prints
// one JSON result with outcome failed, errorCategory configuration, a null
// revision, and the removal named on stderr; it exits 1, having taken no lock
// and touched no slot.
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: release:run fails closed when --mode is passed at all, with an error naming its removal
await test("release integration: fails closed when --mode is passed at all, with an error naming its removal", () => {
  const deployment = deploymentTempRoot("rel-mode");
  try {
    for (const modeArguments of [
      ["--mode", "experience"],
      ["--mode", "compatibility"],
      ["--mode=experience"],
      ["--mode=compatibility"],
      ["--mode="],
    ]) {
      const result = spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL("release.mjs", import.meta.url)),
          ...modeArguments,
        ],
        {
          encoding: "utf8",
          env: systemdEnvironment({ BNEST_DEPLOY_ROOT: deployment }),
        },
      );
      assert.equal(result.status, 1, `${modeArguments.join(" ")} must fail`);
      assert.equal(
        result.stderr,
        `${removedModeMessage()}\n`,
        `${modeArguments.join(" ")} stderr`,
      );
      const printed = parsedJson(result.stdout);
      assert.deepEqual(printed, {
        durationMs: fieldOf(printed, "durationMs"),
        errorCategory: "configuration",
        evidenceIds: [],
        fromState: "preflight",
        migrationState: "not-required",
        nextTransition: "diagnose",
        outcome: "failed",
        releaseRevision: null,
        schemaVersion: 1,
        toState: "stopped",
      });
    }
    assert.deepEqual(readdirSync(deployment, { recursive: true }), []);
  } finally {
    rmSync(deployment, { force: true, recursive: true });
  }
});
