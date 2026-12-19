import test, { beforeEach } from "node:test";
import { settled } from "./release-errors.mjs";
import {
  loadRelease,
  syntheticRelease,
  revision,
  syntheticBeam,
  buildHostFor,
  toolSource,
  releaseModules,
} from "./release-test-support-01.mjs";
import { fakeHost } from "./release-test-support-09.mjs";
import { systemdLog } from "./release-test-support-05.mjs";
import { mkdtempSync, rmSync, existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { ReleaseError, executeRelease, gateManifest } from "./release.mjs";
// oxlint-disable-next-line import/max-dependencies -- the scenario composes several doubles, and one import per double keeps each seam visible
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { present } from "./release-test-values.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

await test("auditBuiltArtifact passes a clean artifact without logging", async () => {
  const { auditBuiltArtifact } = await loadRelease();
  const parent = mkdtempSync(path.join(tmpdir(), "bnest-build-clean-"));
  /** @type {string[]} */
  const logged = [];

  try {
    const clean = syntheticRelease(path.join(parent, "clean"));
    assert.deepEqual(
      auditBuiltArtifact(clean, (message) => logged.push(message)),
      { beams: 2, ebins: 1 },
    );
    assert.deepEqual(logged, []);
  } finally {
    rmSync(parent, { force: true, recursive: true });
  }
});

await test("build rejects a dirty artifact before it writes the manifest", async () => {
  const deploymentRoot = mkdtempSync(path.join(tmpdir(), "bnest-build-dirty-"));

  try {
    syntheticRelease(path.join(deploymentRoot, "releases", revision), {
      beams: {
        "Elixir.BnestApp.TestInstance.beam": syntheticBeam({
          atoms: ["Elixir.BnestApp.TestInstance"],
        }),
      },
    });
    await loadRelease();
    const host = await buildHostFor(deploymentRoot);

    await assert.rejects(
      () => host.build(revision, ["bnest-quick"]),
      (error) => error instanceof ReleaseError && error.category === "artifact",
    );
    assert.equal(
      existsSync(path.join(deploymentRoot, "manifests", `${revision}.json`)),
      false,
    );
  } finally {
    rmSync(deploymentRoot, { force: true, recursive: true });
  }
});

await test("build records the manifest for a clean artifact", async () => {
  const deploymentRoot = mkdtempSync(
    path.join(tmpdir(), "bnest-build-clean-host-"),
  );

  try {
    syntheticRelease(path.join(deploymentRoot, "releases", revision));
    const host = await buildHostFor(deploymentRoot);

    await host.build(revision, ["bnest-quick"]);
    assert.equal(
      existsSync(path.join(deploymentRoot, "manifests", `${revision}.json`)),
      true,
    );
  } finally {
    rmSync(deploymentRoot, { force: true, recursive: true });
  }
});

await test("the audit command audits a release directory and exits nonzero on a violation", () => {
  const cli = fileURLToPath(
    new URL("release-artifact-audit.mjs", import.meta.url),
  );
  const clean = mkdtempSync(path.join(tmpdir(), "bnest-artifact-audit-cli-"));
  const dirty = mkdtempSync(path.join(tmpdir(), "bnest-artifact-audit-cli-"));
  try {
    syntheticRelease(clean);
    syntheticRelease(dirty, {
      beams: {
        "Elixir.BnestApp.TestInstance.beam": syntheticBeam({ atoms: ["x"] }),
      },
    });
    const passed = spawnSync(process.execPath, [cli, clean], {
      encoding: "utf8",
    });
    assert.equal(passed.status, 0, passed.stderr);
    const failed = spawnSync(process.execPath, [cli, dirty], {
      encoding: "utf8",
    });
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /Elixir\.BnestApp\.TestInstance\.beam/u);
    // A call without a release directory is a usage error, which exits 2.
    const usageExitCode = 2;
    const usage = spawnSync(process.execPath, [cli], { encoding: "utf8" });
    assert.equal(usage.status, usageExitCode);
  } finally {
    rmSync(clean, { force: true, recursive: true });
    rmSync(dirty, { force: true, recursive: true });
  }
});

// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: release refuses a built artifact that carries test-only code
await test("runs the artifact audit right after release:build and records artifact-audit before the manifest", async () => {
  const source = toolSource(...releaseModules);
  // The calls inside `build`, not the function definitions above them.
  const build = source.indexOf("buildInWorktree(host, revision);");
  const audit = source.indexOf(
    "auditBuiltArtifact(artifact, (message) => host.log(message));",
  );
  const manifest = source.indexOf(
    "recordManifest(host, revision, evidenceIds);",
  );
  assert.match(
    source,
    /import \{\s*auditReleaseArtifact,\s*ReleaseArtifactAuditError,?\s*\} from "\.\/release-artifact-audit\.mjs";/u,
  );
  assert.ok(build !== -1);
  assert.ok(audit > build);
  assert.ok(manifest > audit);

  const host = fakeHost();
  const result = await executeRelease(host, { drainMs: 0 });
  const position = result.evidenceIds.indexOf("artifact-audit");
  assert.ok(position !== -1);
  assert.equal(result.evidenceIds[position + 1], "artifact-manifest");
});

await test("launches every deployment slot through one shared RELEASE_DISTRIBUTION=none path", () => {
  // Both Blue and Green are started through the same `launchAgent` function
  // (a single call site parameterized by `slot`), so this one assertion
  // structurally covers both slots at once -- there is no second,
  // independently-written launch path that could omit it and silently
  // reintroduce a cross-slot PubSub/Distributed-Erlang assumption.
  const source = toolSource(
    "deployment.mjs",
    "deployment-slots.mjs",
    "deployment-release.mjs",
    "launchd.mjs",
  );
  const definitions = source.match(/function launchAgent\(/gu) ?? [];
  const allOccurrences = source.match(/launchAgent\(/gu) ?? [];
  assert.equal(
    definitions.length,
    1,
    "expected exactly one launchAgent implementation",
  );
  assert.equal(
    allOccurrences.length - definitions.length,
    1,
    "expected exactly one call site sharing that one implementation across both slots",
  );
  assert.match(source, /RELEASE_DISTRIBUTION: "none"/u);
});

await test("proves the two-member draft/offline/exact-once candidate before promotion", () => {
  // The single-stage release keeps the two-`test-user-`-context
  // draft/offline-queue/reconnect/exact-once proof as an ordinary gate: the
  // same grep the removed second-stage manifest ran, now against the ordinary
  // candidate, before promotion. Exactly one gate carries it.
  const grep =
    "Two members prove draft, offline queue, and exact-once catch-up on the promoted candidate";
  const carriers = gateManifest.filter(({ arguments: commandArguments }) =>
    commandArguments.includes(grep),
  );
  assert.equal(carriers.length, 1);
  const [gate] = carriers;
  assert.equal(present(gate).id, "release-family-chat-e2e");
  assert.ok(present(gate).arguments.includes("--skip-nx-cache"));
  assert.equal(present(gate).arguments[2], "bnest-app-fe-e2e");
  const grepArguments = ["--grep", grep];
  assert.deepEqual(
    present(gate).arguments.slice(-grepArguments.length),
    grepArguments,
  );
});

await test("runs one ordered transaction and releases the lock", async () => {
  const host = fakeHost();
  const result = await executeRelease(host, { drainMs: 0 });
  assert.equal(result.outcome, "passed");
  assert.equal(result.releaseRevision, revision);
  assert.equal(result.migrationState, "not-required");
  assert.deepEqual(Object.keys(result).toSorted(), [
    "durationMs",
    "errorCategory",
    "evidenceIds",
    "fromState",
    "migrationState",
    "nextTransition",
    "outcome",
    "releaseRevision",
    "schemaVersion",
    "toState",
  ]);
  assert.deepEqual(host.calls, [
    "preflight",
    "gates",
    "build",
    "migration",
    "candidate:green",
    "activate:green",
    "routed",
    "cleanup:blue",
    `converge:${revision}`,
    "unlock",
  ]);
  assert.ok(result.evidenceIds.includes("convergence"));
});

await test("coalesces a revision that is already active", async () => {
  const host = fakeHost({
    preflight: () =>
      settled(() => {
        host.calls.push("preflight");
        return { activeSlot: "blue", alreadyActive: true, revision };
      }),
  });
  const result = await executeRelease(host);
  assert.equal(result.outcome, "passed");
  assert.ok(result.evidenceIds.includes("coalesced-active"));
  assert.deepEqual(host.calls, ["preflight", "routed", "unlock"]);
});
