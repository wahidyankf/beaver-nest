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

/**
 * Checks that the recorded host calls end with the expected ones.
 * @param {readonly string[]} calls
 * @param {readonly string[]} expected
 */
function assertCallsEndWith(calls, expected) {
  assert.deepEqual(calls.slice(-expected.length), expected);
}

await test("stops before build when a gate fails", async () => {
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

await test("removes a partial artifact when stage capacity is lost before candidate work", async () => {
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

await test("rolls back routed proof failure before cleanup", async () => {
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
  assertCallsEndWith(host.calls, [
    "routed",
    "rollback",
    "discard:green",
    "discard-artifact",
    "unlock",
  ]);
  assert.ok(!host.calls.some((call) => call.startsWith("cleanup")));
});

await test("retires a failed candidate without changing the active route", async () => {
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
  assertCallsEndWith(host.calls, [
    "candidate:green",
    "discard:green",
    "discard-artifact",
    "unlock",
  ]);
  assert.ok(!host.calls.some((call) => call.startsWith("activate")));
});

await test("inspects and recovers a failed promotion", async () => {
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
  assertCallsEndWith(host.calls, [
    "activate:green",
    "recover-activation",
    "discard-artifact",
    "unlock",
  ]);
});

await test("keeps the proven route when only final cleanup fails", async () => {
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
  assertCallsEndWith(host.calls, ["cleanup:blue", "unlock"]);
});

await test("rolls back when resource evidence finds a continuity failure", async () => {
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
  assertCallsEndWith(host.calls, [
    "cleanup:blue",
    "rollback",
    "discard:green",
    "discard-artifact",
    "unlock",
  ]);
});

await test("runs three serialized release transactions without residual state", async () => {
  const transactions = 3;
  for (let cycle = 0; cycle < transactions; cycle += 1) {
    const host = fakeHost();
    // oxlint-disable-next-line eslint/no-await-in-loop -- the three transactions run one after another so residual state would show
    const result = await executeRelease(host, { drainMs: 0 });
    assert.equal(result.outcome, "passed");
    assert.equal(host.calls.at(-1), "unlock");
    assert.equal(host.calls.filter((call) => call === "unlock").length, 1);
  }
});

await test("returns a non-mutating capacity deferral", async () => {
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

await test("returns a non-mutating queued result for lock contention", async () => {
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

await test("accepts only checksum-verified approved migration sets", () => {
  const emptyChecksum = createHash("sha256").update("[]").digest("hex");
  assert.equal(
    verifyMigrationManifest({
      migrationSetChecksum: emptyChecksum,
      migrations: [],
    }),
    "not-required",
  );
  assert.throws(
    () =>
      verifyMigrationManifest({
        migrationSetChecksum: "invalid",
        migrations: [],
      }),
    /checksum does not match/u,
  );
  const approvedMigrations = [
    { id: "flat-files-v1-to-sqlite-v1" },
    {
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
      id: "bnest-persistent-schedules-v1",
      version: 20_260_830_000_000,
    },
  ];
  const approvedChecksum = createHash("sha256")
    .update(JSON.stringify(approvedMigrations))
    .digest("hex");
  assert.equal(
    verifyMigrationManifest({
      migrationSetChecksum: approvedChecksum,
      migrations: approvedMigrations,
    }),
    "declared",
  );
  const mismatchedMigrations = [
    {
      checksum: "stale",
      id: "bnest-persistent-schedules-v1",
      version: 20_260_830_000_000,
    },
  ];
  assert.throws(
    () =>
      verifyMigrationManifest({
        migrationSetChecksum: createHash("sha256")
          .update(JSON.stringify(mismatchedMigrations))
          .digest("hex"),
        migrations: mismatchedMigrations,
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
        migrationSetChecksum: declaredChecksum,
        migrations: declaredMigrations,
      }),
    /approved migration adapter/u,
  );
});

await test("runs the persistent schedules adapter from the immutable release", () => {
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
