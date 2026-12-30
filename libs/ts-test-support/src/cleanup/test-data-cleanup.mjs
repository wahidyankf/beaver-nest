import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

// This module lives at libs/ts-test-support/src/cleanup, four levels below the repository root.
const moduleDirectory = import.meta.dirname;
const repositoryRoot = path.resolve(moduleDirectory, "../../../..");
const defaultRoots = [
  path.join(repositoryRoot, "data/test/runs"),
  path.join(os.homedir(), "bnest/data/test/runs"),
];
// Directories from before marked runs. They carry no marker, so the only test
// is age, and only the direct children of these three exact parents are swept.
const defaultLegacyParents = [
  path.join(os.homedir(), "bnest/data/test/family-chat"),
  path.join(os.homedir(), "bnest/data/test/backup-config"),
  path.join(os.homedir(), "bnest/data/test/backup-repository"),
];
const owner = "bnest-test-harness";

// A run or legacy directory older than a day is stale.
const defaultOlderThanHours = 24;
const millisecondsPerHour = 3_600_000;
// The only accepted option is --older-than-hours followed by its value.
const optionArgumentCount = 2;

/** @typedef {{ removed: number, retained: number }} SweepCounts */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null;
}

/**
 * The code property of a thrown value, when it has one.
 * @param {unknown} error
 * @returns {unknown}
 */
function errorCode(error) {
  return isRecord(error) ? error["code"] : undefined;
}

/**
 * @param {string} candidate
 * @returns {import("node:fs").Stats | undefined}
 */
function lstatOrUndefined(candidate) {
  try {
    return lstatSync(candidate);
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT" || code === "ENOTDIR") {
      return;
    }
    throw error;
  }
}

/**
 * @param {string} candidate
 * @returns {unknown}
 */
function readMarker(candidate) {
  const markerPath = path.join(candidate, ".bnest-test-run.json");
  if (!existsSync(markerPath) || lstatSync(markerPath).isSymbolicLink()) {
    return null;
  }

  try {
    /** @type {unknown} */
    const marker = JSON.parse(readFileSync(markerPath, "utf8"));
    return marker;
  } catch {
    return null;
  }
}

/**
 * @param {unknown} marker
 * @param {string} runId
 * @returns {marker is Record<string, unknown>}
 */
function validMarker(marker, runId) {
  return (
    isRecord(marker) &&
    marker["schemaVersion"] === 1 &&
    marker["recordType"] === "bnest-test-run" &&
    marker["runId"] === runId &&
    marker["owner"] === owner
  );
}

// A marker records its hostname as text; a value of any other JSON type is
// compared through its JSON text.
/**
 * @param {unknown} value
 * @returns {string}
 */
function normalizeHostname(value) {
  if (!value) {
    return "";
  }
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.toLowerCase().split(".", 1)[0] ?? "";
}

/**
 * @param {Record<string, unknown>} marker
 * @returns {boolean}
 */
function ownerAlive(marker) {
  const markerHostname = normalizeHostname(marker["hostname"]);

  if (
    markerHostname &&
    markerHostname !== "local" &&
    markerHostname !== normalizeHostname(os.hostname())
  ) {
    return true;
  }

  const pid = Number(marker["pid"]);
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to another user: alive.
    return errorCode(error) === "EPERM";
  }
}

// Removes the stale runs under each root. A run that is not ours, is still
// fresh, or whose owner is alive is retained.
/**
 * @param {readonly string[]} roots
 * @param {number} threshold
 * @returns {SweepCounts}
 */
function sweepRoots(roots, threshold) {
  let removed = 0;
  let retained = 0;

  for (const root of roots) {
    if (!existsSync(root) || lstatSync(root).isSymbolicLink()) {
      continue;
    }

    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) {
        continue;
      }
      const candidate = path.join(root, entry.name);
      if (path.dirname(path.resolve(candidate)) !== path.resolve(root)) {
        continue;
      }

      const marker = readMarker(candidate);
      if (!validMarker(marker, entry.name)) {
        retained += 1;
        continue;
      }

      const createdAt = Date.parse(String(marker["createdAt"]));
      if (
        !Number.isFinite(createdAt) ||
        createdAt > threshold ||
        ownerAlive(marker)
      ) {
        retained += 1;
        continue;
      }

      rmSync(candidate, { force: false, recursive: true });
      removed += 1;
    }
  }

  return { removed, retained };
}

// Removes the stale entries under each legacy parent, judged by modification time.
/**
 * @param {readonly string[]} legacyParents
 * @param {number} threshold
 * @returns {SweepCounts}
 */
function sweepLegacyParents(legacyParents, threshold) {
  let removed = 0;
  let retained = 0;

  for (const parent of legacyParents) {
    // `lstat` does not follow links, so a symlinked parent is not a directory here.
    const parentInfo = lstatOrUndefined(parent);
    if (!parentInfo?.isDirectory()) {
      continue;
    }

    for (const name of readdirSync(parent)) {
      const candidate = path.join(parent, name);
      // Another sweep may remove the entry after it was listed. It is then gone, not retained.
      const candidateInfo = lstatOrUndefined(candidate);
      if (candidateInfo === undefined) {
        continue;
      }
      if (!candidateInfo.isDirectory() || candidateInfo.mtimeMs > threshold) {
        retained += 1;
        continue;
      }

      rmSync(candidate, { force: false, recursive: true });
      removed += 1;
    }
  }

  return { removed, retained };
}

// A stale run is removed with everything under it, including its test
// instances, so the instance directories need no separate sweep.
/**
 * @param {{ roots?: readonly string[], legacyParents?: readonly string[], olderThanHours?: number, now?: number }} [options]
 * @returns {SweepCounts}
 */
export function cleanupStaleTestData({
  roots = defaultRoots,
  legacyParents = defaultLegacyParents,
  olderThanHours = defaultOlderThanHours,
  now = Date.now(),
} = {}) {
  const threshold = now - olderThanHours * millisecondsPerHour;
  const fromRoots = sweepRoots(roots, threshold);
  const fromLegacy = sweepLegacyParents(legacyParents, threshold);
  return {
    removed: fromRoots.removed + fromLegacy.removed,
    retained: fromRoots.retained + fromLegacy.retained,
  };
}

/**
 * @param {readonly string[]} commandArguments
 * @returns {number}
 */
export function parseOlderThanHours(commandArguments) {
  if (commandArguments.length === 0) {
    return defaultOlderThanHours;
  }
  if (
    commandArguments.length !== optionArgumentCount ||
    commandArguments[0] !== "--older-than-hours"
  ) {
    throw new Error(
      "usage: node tools/test-data-cleanup.mjs [--older-than-hours <hours>]",
    );
  }

  const value = Number(commandArguments[1]);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error("hours must be non-negative");
  }
  return value;
}

// The app keeps the published operator command as a symlink to this file, so the real path is compared.
const firstCommandArgument = 2;

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  const result = cleanupStaleTestData({
    olderThanHours: parseOlderThanHours(
      process.argv.slice(firstCommandArgument),
    ),
  });
  process.stdout.write(
    `test data cleanup: removed=${result.removed} retained=${result.retained}\n`,
  );
}
