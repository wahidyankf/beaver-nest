import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  generateTestControlSecret,
  listTestInstanceLeaks,
  runBaseLeaks,
  tearDownTestInstances,
} from "./test-runtime.mts";
import type { TestRuntime } from "./test-runtime.mts";
import type { TestingState } from "./testing-control.mts";

const instanceId = "a1b2c3d4e5f6g7h8";

// Both roots live under a temporary directory, never under data/test or ~/bnest.
function temporaryRuntime(): { runtime: TestRuntime; cleanup: () => void } {
  const base = mkdtempSync(path.join(os.tmpdir(), "bnest-runtime-test-"));
  const runtimePath = path.join(base, "flat", "unit-run-1");
  const sqlitePath = path.join(base, "sqlite", "unit-run-1");
  mkdirSync(runtimePath, { recursive: true });
  mkdirSync(sqlitePath, { recursive: true });

  return {
    cleanup: () => {
      rmSync(base, { force: true, recursive: true });
    },
    runtime: { path: runtimePath, runId: "unit-run-1", sqlitePath },
  };
}

function stateWith(
  instance: TestingState["instance"],
  runId = "unit-run-1",
): TestingState {
  return { instance, runId, schemaVersion: 1 };
}

await test("generates a fresh 32-byte secret as 64 hex characters for each run", () => {
  const first = generateTestControlSecret();
  const second = generateTestControlSecret();

  assert.match(first, /^[0-9a-f]{64}$/u);
  assert.match(second, /^[0-9a-f]{64}$/u);
  assert.notEqual(first, second);
});

await test("lists instance entries in both roots and reports none for a clean run", () => {
  const { runtime, cleanup } = temporaryRuntime();

  try {
    assert.deepEqual(listTestInstanceLeaks(runtime), []);

    mkdirSync(path.join(runtime.path, "instances", instanceId), {
      recursive: true,
    });
    mkdirSync(path.join(runtime.sqlitePath, "instances", "0123456789abcdef"), {
      recursive: true,
    });

    assert.deepEqual(
      listTestInstanceLeaks(runtime).toSorted(),
      [
        path.join(runtime.path, "instances", instanceId),
        path.join(runtime.sqlitePath, "instances", "0123456789abcdef"),
      ].toSorted(),
    );
  } finally {
    cleanup();
  }
});

await test("reports a symlinked instances directory without listing its target", () => {
  const { runtime, cleanup } = temporaryRuntime();
  const outside = mkdtempSync(path.join(os.tmpdir(), "bnest-runtime-out-"));

  try {
    writeFileSync(path.join(outside, "sentinel"), "preserve");
    symlinkSync(outside, path.join(runtime.path, "instances"));

    assert.deepEqual(listTestInstanceLeaks(runtime), [
      path.join(runtime.path, "instances"),
    ]);
    assert.equal(
      readFileSync(path.join(outside, "sentinel"), "utf8"),
      "preserve",
    );
  } finally {
    cleanup();
    rmSync(outside, { force: true, recursive: true });
  }
});

await test("finds account files and SQLite files in the run base", () => {
  const { runtime, cleanup } = temporaryRuntime();

  try {
    assert.deepEqual(runBaseLeaks(runtime), []);

    mkdirSync(path.join(runtime.path, "users"), { recursive: true });
    writeFileSync(path.join(runtime.path, "users", "test-user-x.json"), "{}");
    mkdirSync(path.join(runtime.path, "system", "accounts"), {
      recursive: true,
    });
    writeFileSync(
      path.join(runtime.path, "system", "accounts", "test-user-x.json"),
      "{}",
    );
    writeFileSync(path.join(runtime.sqlitePath, "bnest.sqlite3"), "");

    assert.deepEqual(
      runBaseLeaks(runtime).toSorted(),
      [
        path.join(runtime.path, "users"),
        path.join(runtime.path, "system", "accounts"),
        path.join(runtime.sqlitePath, "bnest.sqlite3"),
      ].toSorted(),
    );
  } finally {
    cleanup();
  }
});

await test("tears down the current instance and checks the base", async () => {
  const { runtime, cleanup } = temporaryRuntime();
  const deleted: string[] = [];
  const state = stateWith({
    createdAt: "2026-11-08T00:00:00.000Z",
    generation: `test-${instanceId}`,
    instanceId,
    label: "smoke",
    phase: "sqlite_primary",
  });

  try {
    await tearDownTestInstances({
      client: {
        deleteInstance: async (id) => {
          deleted.push(id);
        },
        state: async () => state,
      },
      runtime,
    });
    assert.deepEqual(deleted, [instanceId]);
  } finally {
    cleanup();
  }
});

await test("does not delete when no instance is current", async () => {
  const { runtime, cleanup } = temporaryRuntime();
  const deleted: string[] = [];

  try {
    await tearDownTestInstances({
      client: {
        deleteInstance: async (id) => {
          deleted.push(id);
        },
        state: async () => stateWith(null),
      },
      runtime,
    });
    assert.deepEqual(deleted, []);
  } finally {
    cleanup();
  }
});

await test("refuses teardown when the server serves another run", async () => {
  const { runtime, cleanup } = temporaryRuntime();
  const deleted: string[] = [];

  try {
    await assert.rejects(
      tearDownTestInstances({
        client: {
          deleteInstance: async (id) => {
            deleted.push(id);
          },
          state: async () => stateWith(null, "other-run"),
        },
        runtime,
      }),
      /other-run/u,
    );
    assert.deepEqual(deleted, []);
  } finally {
    cleanup();
  }
});

await test("fails teardown when the run base is not data-free", async () => {
  const { runtime, cleanup } = temporaryRuntime();

  try {
    mkdirSync(path.join(runtime.path, "users"), { recursive: true });
    writeFileSync(path.join(runtime.path, "users", "test-user-x.json"), "{}");

    await assert.rejects(
      tearDownTestInstances({
        client: {
          deleteInstance: async () => {
            // This scenario has no current instance to delete.
          },
          state: async () => stateWith(null),
        },
        runtime,
      }),
      /not data-free/u,
    );
  } finally {
    cleanup();
  }
});

await test("the runtime no longer creates a backup repository outside the run roots", () => {
  const source = readFileSync(
    new URL("test-runtime.mts", import.meta.url),
    "utf8",
  );

  assert.equal(source.includes("backup-repository"), false);
  assert.equal(/\bgit\b/u.test(source), false);
});

await test("global teardown no longer removes the roots while the server may write", () => {
  const source = readFileSync(
    new URL("test-runtime.mts", import.meta.url),
    "utf8",
  );
  const start = source.indexOf("export async function globalTeardown");
  assert.notEqual(start, -1);
  const teardown = source.slice(start);

  assert.equal(teardown.includes("cleanupTestRuntime("), false);
});

// Each suite's global teardown names its own backend port. The shared teardown reads no port of its
// own, so the BE default cannot reach the FE run.
await test("global teardown takes its backend port from the suite that calls it", () => {
  const source = readFileSync(
    new URL("test-runtime.mts", import.meta.url),
    "utf8",
  );
  const start = source.indexOf("export async function globalTeardown");
  assert.notEqual(start, -1);
  const teardown = source.slice(start);

  assert.doesNotMatch(teardown, /BNEST_BE_E2E_PORT|4030/u);
  assert.match(teardown, /resolveBackendPort\(\)/u);
});
