import test, { beforeEach } from "node:test";
import { settled } from "./release-errors.mjs";

import { toolSource } from "./release-test-support-01.mjs";
import { fakeHost } from "./release-test-support-09.mjs";
import { systemdLog } from "./release-test-support-05.mjs";

import {
  ReleaseError,
  executeRelease,
  verifyMigrationManifest,
} from "./release.mjs";

import assert from "node:assert/strict";

import { createHash } from "node:crypto";

import { readFileSync, writeFileSync } from "node:fs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

test("stops before build when a gate fails", async () => {
  const host = fakeHost({
    runGates: () =>
      settled(() => {
        host.calls.push("gates");
        throw new ReleaseError("gate", "gate failed");
      }),
  });
  const result = await executeRelease(host);
  assert.equal(result.outcome, "failed");
  assert.equal(result.errorCategory, "gate");
  assert.deepEqual(host.calls, ["preflight", "gates", "unlock"]);
});

test("removes a partial artifact when stage capacity is lost before candidate work", async () => {
  const host = fakeHost({
    build: () =>
      settled(() => {
        host.calls.push("build");
        throw new ReleaseError("capacity", "swap-in occurred", "deferred");
      }),
  });
  const result = await executeRelease(host);
  assert.equal(result.outcome, "deferred");
  assert.equal(result.nextTransition, "preflight");
  assert.deepEqual(host.calls, [
    "preflight",
    "gates",
    "build",
    "discard-artifact",
    "unlock",
  ]);
  assert.ok(!host.calls.some((call) => call.startsWith("candidate")));
});

test("rolls back routed proof failure before cleanup", async () => {
  const host = fakeHost({
    proveRouted: () =>
      settled(() => {
        host.calls.push("routed");
        throw new ReleaseError("routed-proof", "routed proof failed");
      }),
  });
  const result = await executeRelease(host);
  assert.equal(result.outcome, "rolled-back");
  assert.equal(result.errorCategory, "routed-proof");
  assert.deepEqual(host.calls.slice(-5), [
    "routed",
    "rollback",
    "discard:green",
    "discard-artifact",
    "unlock",
  ]);
  assert.ok(!host.calls.some((call) => call.startsWith("cleanup")));
});

test("retires a failed candidate without changing the active route", async () => {
  const host = fakeHost({
    prepareCandidate: (slot) =>
      settled(() => {
        host.calls.push(`candidate:${slot}`);
        throw new ReleaseError("candidate", "candidate failed");
      }),
  });
  const result = await executeRelease(host);
  assert.equal(result.outcome, "failed");
  assert.equal(result.errorCategory, "candidate");
  assert.deepEqual(host.calls.slice(-4), [
    "candidate:green",
    "discard:green",
    "discard-artifact",
    "unlock",
  ]);
  assert.ok(!host.calls.some((call) => call.startsWith("activate")));
});

test("inspects and recovers a failed promotion", async () => {
  const host = fakeHost({
    activate: (slot) =>
      settled(() => {
        host.calls.push(`activate:${slot}`);
        throw new ReleaseError("promotion", "promotion failed");
      }),
  });
  const result = await executeRelease(host);
  assert.equal(result.outcome, "failed");
  assert.equal(result.errorCategory, "promotion");
  assert.deepEqual(host.calls.slice(-4), [
    "activate:green",
    "recover-activation",
    "discard-artifact",
    "unlock",
  ]);
});

test("keeps the proven route when only final cleanup fails", async () => {
  const host = fakeHost({
    drainAndCleanup: (slot) =>
      settled(() => {
        host.calls.push(`cleanup:${slot}`);
        throw new ReleaseError("cleanup", "cleanup failed");
      }),
  });
  const result = await executeRelease(host);
  assert.equal(result.outcome, "failed");
  assert.equal(result.nextTransition, "cleanup");
  assert.ok(!host.calls.includes("rollback"));
  assert.deepEqual(host.calls.slice(-2), ["cleanup:blue", "unlock"]);
});

test("rolls back when resource evidence finds a continuity failure", async () => {
  const host = fakeHost({
    drainAndCleanup: (slot) =>
      settled(() => {
        host.calls.push(`cleanup:${slot}`);
        throw new ReleaseError("continuity", "health failed");
      }),
  });
  const result = await executeRelease(host);
  assert.equal(result.outcome, "rolled-back");
  assert.equal(result.nextTransition, "preflight");
  assert.deepEqual(host.calls.slice(-5), [
    "cleanup:blue",
    "rollback",
    "discard:green",
    "discard-artifact",
    "unlock",
  ]);
});

test("runs three serialized release transactions without residual state", async () => {
  for (let cycle = 0; cycle < 3; cycle += 1) {
    const host = fakeHost();
    // oxlint-disable-next-line eslint/no-await-in-loop -- the three transactions run one after another so residual state would show
    const result = await executeRelease(host, { drainMs: 0 });
    assert.equal(result.outcome, "passed");
    assert.equal(host.calls.at(-1), "unlock");
    assert.equal(host.calls.filter((call) => call === "unlock").length, 1);
  }
});

test("returns a non-mutating capacity deferral", async () => {
  const host = fakeHost({
    preflight: () =>
      settled(() => {
        host.calls.push("preflight");
        throw new ReleaseError("capacity", "capacity unavailable", "deferred");
      }),
  });
  const result = await executeRelease(host);
  assert.equal(result.outcome, "deferred");
  assert.equal(result.nextTransition, "preflight");
  assert.deepEqual(host.calls, ["preflight", "unlock"]);
});

test("returns a non-mutating queued result for lock contention", async () => {
  const host = fakeHost({
    preflight: () =>
      settled(() => {
        host.calls.push("preflight");
        throw new ReleaseError("concurrency", "lock busy", "queued");
      }),
  });
  const result = await executeRelease(host);
  assert.equal(result.outcome, "queued");
  assert.equal(result.errorCategory, "concurrency");
  assert.deepEqual(host.calls, ["preflight", "unlock"]);
});

// oxlint-disable-next-line eslint/max-lines-per-function -- the approved, mismatched and declared sets are checked against one checksum rule in sequence
test("accepts only checksum-verified approved migration sets", () => {
  const emptyChecksum = createHash("sha256").update("[]").digest("hex");
  assert.equal(
    verifyMigrationManifest({
      migrations: [],
      migrationSetChecksum: emptyChecksum,
    }),
    "not-required",
  );
  assert.throws(
    () =>
      verifyMigrationManifest({
        migrations: [],
        migrationSetChecksum: "invalid",
      }),
    /checksum does not match/u,
  );
  const approvedMigrations = [
    { id: "flat-files-v1-to-sqlite-v1" },
    {
      id: "bnest-persistent-schedules-v1",
      version: 20260830000000,
      checksum: createHash("sha256")
        .update(
          readFileSync(
            new URL(
              "../priv/sqlite_repo/migrations/20260830000000_add_persistent_schedules.exs",
              import.meta.url,
            ),
          ),
        )
        .digest("hex"),
    },
  ];
  const approvedChecksum = createHash("sha256")
    .update(JSON.stringify(approvedMigrations))
    .digest("hex");
  assert.equal(
    verifyMigrationManifest({
      migrations: approvedMigrations,
      migrationSetChecksum: approvedChecksum,
    }),
    "declared",
  );
  const mismatchedMigrations = [
    {
      id: "bnest-persistent-schedules-v1",
      version: 20260830000000,
      checksum: "stale",
    },
  ];
  assert.throws(
    () =>
      verifyMigrationManifest({
        migrations: mismatchedMigrations,
        migrationSetChecksum: createHash("sha256")
          .update(JSON.stringify(mismatchedMigrations))
          .digest("hex"),
      }),
    /immutable adapter/u,
  );
  const declaredMigrations = [{ id: "expand-1" }];
  const declaredChecksum = createHash("sha256")
    .update(JSON.stringify(declaredMigrations))
    .digest("hex");
  assert.throws(
    () =>
      verifyMigrationManifest({
        migrations: declaredMigrations,
        migrationSetChecksum: declaredChecksum,
      }),
    /approved migration adapter/u,
  );
});

test("runs the persistent schedules adapter from the immutable release", () => {
  const source = toolSource(
    "deployment.mjs",
    "deployment-slots.mjs",
    "deployment-release.mjs",
    "launchd.mjs",
  );

  assert.match(source, /case "release:migrate"/u);
  assert.match(
    source,
    /PersistentSchedules\.apply_and_verify!\(DateTime\.utc_now\(\)\)/u,
  );
  assert.match(source, /BNEST_REPOSITORY_ROOT: repositoryRoot/u);
});
