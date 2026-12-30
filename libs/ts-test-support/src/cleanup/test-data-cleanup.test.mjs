import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { cleanupStaleTestData } from "./test-data-cleanup.mjs";
import { now, markedRun } from "./test-data-cleanup-support.mjs";

await test("removes only stale marked direct children", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "bnest-cleanup-test-"));

  try {
    const old = markedRun(root, "old", "2026-01-01T00:00:00.000Z");
    const recent = markedRun(root, "recent", "2026-08-29T11:30:00.000Z");
    mkdirSync(path.join(root, "unmarked"));

    const result = cleanupStaleTestData({
      legacyParents: [],
      now,
      olderThanHours: 24,
      roots: [root],
    });

    assert.equal(result.removed, 1);
    // The recent run and the unmarked directory stay.
    const expectedRetained = 2;
    assert.equal(result.retained, expectedRetained);
    assert.equal(path.dirname(old), root);
    assert.equal(existsSync(old), false);
    assert.equal(existsSync(recent), true);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("retains a stale run while its owner process is alive", () => {
  const root = mkdtempSync(
    path.join(os.tmpdir(), "bnest-cleanup-active-test-"),
  );

  try {
    const active = markedRun(root, "active", "2026-01-01T00:00:00.000Z", {
      hostname: os.hostname(),
      pid: process.pid,
    });

    const result = cleanupStaleTestData({
      legacyParents: [],
      now,
      olderThanHours: 0,
      roots: [root],
    });

    assert.deepEqual(result, { removed: 0, retained: 1 });
    assert.equal(existsSync(active), true);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("retains a stale run whose owner pid exists under another user", () => {
  // Pid 1 is alive for every user. For a user who cannot signal it, kill(2)
  // answers EPERM, which means alive, not dead.
  const root = mkdtempSync(path.join(os.tmpdir(), "bnest-cleanup-eperm-test-"));

  try {
    const foreign = markedRun(
      root,
      "foreign-owner",
      "2026-01-01T00:00:00.000Z",
      {
        hostname: os.hostname(),
        pid: 1,
      },
    );

    const result = cleanupStaleTestData({
      legacyParents: [],
      now,
      olderThanHours: 0,
      roots: [root],
    });

    assert.deepEqual(result, { removed: 0, retained: 1 });
    assert.equal(existsSync(foreign), true);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("matches short and fully qualified forms of the local hostname", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "bnest-cleanup-host-test-"));

  try {
    const active = markedRun(
      root,
      "active-short-host",
      "2026-01-01T00:00:00.000Z",
      {
        hostname: os.hostname().split(".", 1)[0],
        pid: process.pid,
      },
    );

    const result = cleanupStaleTestData({
      legacyParents: [],
      now,
      olderThanHours: 0,
      roots: [root],
    });

    assert.deepEqual(result, { removed: 0, retained: 1 });
    assert.equal(existsSync(active), true);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("cleans an inactive legacy marker with an unavailable hostname", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "bnest-cleanup-local-test-"));

  try {
    const stale = markedRun(root, "stale-local", "2026-01-01T00:00:00.000Z", {
      hostname: "local",
      pid: 99_999_999,
    });

    const result = cleanupStaleTestData({
      legacyParents: [],
      now,
      olderThanHours: 0,
      roots: [root],
    });

    assert.deepEqual(result, { removed: 1, retained: 0 });
    assert.equal(existsSync(stale), false);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("never follows a symlinked run directory", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "bnest-cleanup-link-test-"));
  const outside = mkdtempSync(
    path.join(os.tmpdir(), "bnest-cleanup-outside-test-"),
  );

  try {
    writeFileSync(path.join(outside, "sentinel"), "preserve");
    symlinkSync(outside, path.join(root, "linked"));

    const result = cleanupStaleTestData({
      legacyParents: [],
      now,
      olderThanHours: 0,
      roots: [root],
    });

    assert.deepEqual(result, { removed: 0, retained: 0 });
    assert.equal(existsSync(path.join(outside, "sentinel")), true);
  } finally {
    rmSync(root, { force: true, recursive: true });
    rmSync(outside, { force: true, recursive: true });
  }
});

await test("removes a stale run together with its test instances", () => {
  const root = mkdtempSync(
    path.join(os.tmpdir(), "bnest-cleanup-instance-test-"),
  );
  const instanceId = "a1b2c3d4e5f6g7h8";

  try {
    const run = markedRun(
      root,
      "stale-with-instance",
      "2026-01-01T00:00:00.000Z",
      {
        hostname: os.hostname(),
        pid: 99_999_999,
      },
    );
    const instance = path.join(run, "instances", instanceId);
    mkdirSync(path.join(instance, "db"), { recursive: true });
    writeFileSync(path.join(instance, "db", "bnest.sqlite3"), "");
    writeFileSync(
      path.join(instance, ".bnest-test-instance.json"),
      JSON.stringify({
        createdAt: "2026-01-01T00:00:00.000Z",
        instanceId,
        owner: "bnest-test-harness",
        recordType: "bnest-test-instance",
        runId: "stale-with-instance",
        schemaVersion: 1,
      }),
    );

    const result = cleanupStaleTestData({
      legacyParents: [],
      now,
      olderThanHours: 24,
      roots: [root],
    });

    assert.deepEqual(result, { removed: 1, retained: 0 });
    assert.equal(existsSync(instance), false);
    assert.equal(existsSync(run), false);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("retains a stale run with instances while its owner process is alive", () => {
  const root = mkdtempSync(
    path.join(os.tmpdir(), "bnest-cleanup-live-instance-test-"),
  );

  try {
    const run = markedRun(
      root,
      "live-with-instance",
      "2026-01-01T00:00:00.000Z",
      {
        hostname: os.hostname(),
        pid: process.pid,
      },
    );
    const instance = path.join(run, "instances", "a1b2c3d4e5f6g7h8");
    mkdirSync(instance, { recursive: true });

    const result = cleanupStaleTestData({
      legacyParents: [],
      now,
      olderThanHours: 24,
      roots: [root],
    });

    assert.deepEqual(result, { removed: 0, retained: 1 });
    assert.equal(existsSync(instance), true);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
