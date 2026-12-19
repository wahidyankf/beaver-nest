import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";

// Every call passes `legacyParents: []` unless it tests the legacy sweep on
// temporary directories. Without it the default would sweep the real
// ~/bnest/data/test legacy directories from a test run.
export const now = Date.parse("2026-08-29T12:00:00.000Z");

/**
 * @param {string} root
 * @param {string} runId
 * @param {string} createdAt
 * @param {Record<string, unknown>} [extra]
 * @returns {string}
 */
export function markedRun(root, runId, createdAt, extra = {}) {
  const directory = path.join(root, runId);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    path.join(directory, ".bnest-test-run.json"),
    JSON.stringify({
      createdAt,
      owner: "bnest-test-harness",
      recordType: "bnest-test-run",
      runId,
      schemaVersion: 1,
      ...extra,
    }),
  );
  return directory;
}

/**
 * @param {string} directory
 * @param {string} isoTime
 */
export function ageDirectory(directory, isoTime) {
  const date = new Date(isoTime);
  utimesSync(directory, date, date);
}
