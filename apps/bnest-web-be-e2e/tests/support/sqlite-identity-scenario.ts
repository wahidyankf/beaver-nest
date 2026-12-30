import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestInfo } from "@playwright/test";
import type { StorageScenario } from "./sqlite-storage";
import {
  cleanupTestRuntime,
  createTestRuntime,
} from "../../../../libs/ts-test-support/src/e2e/test-runtime.mts";
import type { TestRuntime } from "../../../../libs/ts-test-support/src/e2e/test-runtime.mts";

// The isolated storage scenario of the identity cutover steps. sqlite-identity.ts runs the evidence against it.

// The hex characters of a digest kept in a run label.
const DIGEST_LABEL_LENGTH = 12;

// The application runs over the marked runtime root, while the flat source
// being migrated and retired is `flat-source` inside the paired marked SQLite
// root. Retirement removes every verified file under the root it is given, so
// that root never holds a run marker, the database, or the application's own
// flat root.
export type IdentityStorageScenario = StorageScenario & {
  readonly pairedRuntime: TestRuntime;
};

// The directory, inside the paired SQLite root, that holds the flat source.
export const flatSourceName = "flat-source";

export function isolatedIdentityStorageScenario(
  testInfo: TestInfo,
  label: string,
): IdentityStorageScenario {
  const digest = createHash("sha256")
    .update(
      `${testInfo.project.name}:${testInfo.file}:${testInfo.title}:${label}`,
    )
    .digest("hex")
    .slice(0, DIGEST_LABEL_LENGTH);
  const runtime = createTestRuntime(`sqlite-identity-${digest}`);
  const pointerDirectory = path.join(runtime.path, "storage-config");
  mkdirSync(pointerDirectory, { recursive: true });
  const flatRoot = path.join(runtime.sqlitePath, flatSourceName);
  mkdirSync(flatRoot);

  return {
    flatRoot,
    homeDirectory: os.homedir(),
    pairedRuntime: runtime,
    pointerPath: path.join(pointerDirectory, "storage.json"),
    runId: runtime.runId,
  };
}

export function cleanupIdentityStorageScenario(
  scenario: IdentityStorageScenario,
): void {
  cleanupTestRuntime(scenario.pairedRuntime);
}
