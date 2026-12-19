import assert from "node:assert/strict";
import fs, {
  existsSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test, { mock } from "node:test";
import {
  cleanupStaleTestData,
  parseOlderThanHours,
} from "./test-data-cleanup.mjs";
import { now, markedRun, ageDirectory } from "./test-data-cleanup-support.mjs";

await test("sweeps only stale direct children of the three exact legacy parents", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "bnest-legacy-test-"));
  const familyChat = path.join(home, "data", "test", "family-chat");
  const backupConfig = path.join(home, "data", "test", "backup-config");
  const backupRepository = path.join(home, "data", "test", "backup-repository");

  try {
    for (const parent of [familyChat, backupConfig, backupRepository]) {
      mkdirSync(parent, { recursive: true });
    }

    const staleRun = path.join(familyChat, "run-old");
    mkdirSync(path.join(staleRun, "nested"), { recursive: true });
    writeFileSync(path.join(staleRun, "bnest.sqlite3"), "");
    ageDirectory(staleRun, "2026-01-01T00:00:00.000Z");

    const freshRun = path.join(familyChat, "run-new");
    mkdirSync(freshRun);
    ageDirectory(freshRun, "2026-08-29T11:30:00.000Z");

    const staleConfig = path.join(backupConfig, "config-old");
    mkdirSync(staleConfig);
    ageDirectory(staleConfig, "2026-01-01T00:00:00.000Z");

    const looseFile = path.join(backupConfig, "loose.json");
    writeFileSync(looseFile, "{}");
    ageDirectory(looseFile, "2026-01-01T00:00:00.000Z");

    const staleRepository = path.join(backupRepository, "repo-old");
    mkdirSync(staleRepository);
    ageDirectory(staleRepository, "2026-01-01T00:00:00.000Z");

    // A sibling that only shares a prefix, and a stale directory under a
    // parent that is not on the list, must both survive.
    const prefixSibling = path.join(home, "data", "test", "family-chat-old");
    mkdirSync(prefixSibling);
    ageDirectory(prefixSibling, "2026-01-01T00:00:00.000Z");
    const unlisted = path.join(home, "data", "test", "other", "stale");
    mkdirSync(unlisted, { recursive: true });
    ageDirectory(unlisted, "2026-01-01T00:00:00.000Z");

    const result = cleanupStaleTestData({
      legacyParents: [familyChat, backupConfig, backupRepository],
      now,
      olderThanHours: 24,
      roots: [],
    });

    assert.deepEqual(result, { removed: 3, retained: 2 });
    assert.equal(existsSync(staleRun), false);
    assert.equal(existsSync(staleConfig), false);
    assert.equal(existsSync(staleRepository), false);
    assert.equal(existsSync(freshRun), true);
    assert.equal(existsSync(looseFile), true);
    assert.equal(existsSync(prefixSibling), true);
    assert.equal(existsSync(unlisted), true);
  } finally {
    rmSync(home, { force: true, recursive: true });
  }
});

await test("skips a legacy child that a concurrent removal takes after it was listed", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "bnest-legacy-race-test-"));
  const parent = path.join(home, "family-chat");
  const vanished = path.join(parent, "run-removed-concurrently");
  const stale = path.join(parent, "run-old");
  /** @type {(path: string, ...rest: unknown[]) => unknown} */
  const originalLstat = fs.lstatSync;

  try {
    mkdirSync(vanished, { recursive: true });
    ageDirectory(vanished, "2026-01-01T00:00:00.000Z");
    mkdirSync(stale);
    ageDirectory(stale, "2026-01-01T00:00:00.000Z");

    // The listing saw `vanished`, then another sweep removed it before inspection.
    /** @type {(candidate: string, ...options: unknown[]) => unknown} */
    const lstatDouble = (candidate, ...options) => {
      if (candidate === vanished) {
        throw Object.assign(new Error(`ENOENT: ${candidate}`), {
          code: "ENOENT",
        });
      }
      return originalLstat(candidate, ...options);
    };
    mock.method(fs, "lstatSync", lstatDouble);
    syncBuiltinESMExports();

    const result = cleanupStaleTestData({
      legacyParents: [parent],
      now,
      olderThanHours: 24,
      roots: [],
    });

    assert.deepEqual(result, { removed: 1, retained: 0 });
    assert.equal(existsSync(stale), false);
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
    rmSync(home, { force: true, recursive: true });
  }
});

// @scenario specs/apps/bnest/app-be/behaviours/operator_commands.feature: node tools/test-data-cleanup.mjs removes only stale marked test runs and reports the counts
await test("retains a stale run whose owner lives on another host", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "bnest-cleanup-host-test-"));

  try {
    const foreign = markedRun(
      root,
      "foreign-owner",
      "2026-01-01T00:00:00.000Z",
      {
        hostname: "other-host",
        pid: 99_999_999,
      },
    );

    const result = cleanupStaleTestData({
      legacyParents: [],
      now,
      olderThanHours: 24,
      roots: [root],
    });

    assert.deepEqual(result, { removed: 0, retained: 1 });
    assert.equal(existsSync(foreign), true);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

// @scenario specs/apps/bnest/app-be/behaviours/operator_commands.feature: Test-data cleanup refuses bad arguments and negative hours
await test("parseOlderThanHours defaults to 24 hours", () => {
  const defaultHours = 24;
  const requestedHours = 48;
  assert.equal(parseOlderThanHours([]), defaultHours);
  assert.equal(
    parseOlderThanHours(["--older-than-hours", String(requestedHours)]),
    requestedHours,
  );
});

await test("parseOlderThanHours refuses bad arguments with its usage line", () => {
  for (const commandArguments of [
    ["--unknown"],
    ["--older-than-hours"],
    ["extra"],
    ["--older-than-hours", "1", "extra"],
  ]) {
    assert.throws(() => parseOlderThanHours(commandArguments), {
      message:
        "usage: node tools/test-data-cleanup.mjs [--older-than-hours <hours>]",
    });
  }
});

await test("parseOlderThanHours refuses negative and non-numeric hours", () => {
  for (const commandArguments of [
    ["--older-than-hours", "-1"],
    ["--older-than-hours", "lot"],
  ]) {
    assert.throws(() => parseOlderThanHours(commandArguments), {
      message: "hours must be non-negative",
    });
  }
});

await test("never follows a symlinked legacy parent or a symlinked legacy child", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "bnest-legacy-link-test-"));
  const outside = mkdtempSync(
    path.join(os.tmpdir(), "bnest-legacy-outside-test-"),
  );

  try {
    const outsideStale = path.join(outside, "stale");
    mkdirSync(outsideStale);
    ageDirectory(outsideStale, "2026-01-01T00:00:00.000Z");

    // A symlinked parent is skipped entirely.
    const linkedParent = path.join(home, "family-chat");
    symlinkSync(outside, linkedParent);

    // A symlinked child under a real parent is retained and never followed.
    const realParent = path.join(home, "backup-config");
    mkdirSync(realParent);
    symlinkSync(outside, path.join(realParent, "linked"));

    const result = cleanupStaleTestData({
      legacyParents: [linkedParent, realParent],
      now,
      olderThanHours: 24,
      roots: [],
    });

    assert.deepEqual(result, { removed: 0, retained: 1 });
    assert.equal(existsSync(outsideStale), true);
  } finally {
    rmSync(home, { force: true, recursive: true });
    rmSync(outside, { force: true, recursive: true });
  }
});
