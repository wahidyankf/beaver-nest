import { existsSync } from "node:fs";
import path from "node:path";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { currentInstance } from "./active-instance.mts";
import { initializeBackupRepository } from "../../../../libs/ts-test-support/src/e2e/backup-repository.mts";
import { login } from "./authentication";
import { currentIdentities } from "./instance-identities";
import { readLivePointer } from "./sqlite-storage";
import { backupConfigPath, sqliteRunRoot } from "./live-sqlite";

// The save of the default destination and the checks of what it wrote live in default-backup-results.ts.

// The "A daily backup with no saved folder ..." scenario over the live server: the run's default backup repository for this
// instance, the folder the page rendered, and the receipt and last result of the backup the save verified.
export interface DefaultBackupWorld {
  readonly configPath?: string;
  readonly repository?: string;
  readonly renderedDirectory?: string;
  readonly lastResult?: string | undefined;
  readonly receipts?: readonly string[];
  readonly marker?: Readonly<Record<string, unknown>>;
}

// Each spawn and each delete removes the run's backup configuration file (ADR 001, section 3), so the scenario starts
// with Backup's own default. This checks that precondition instead of removing a file.
// The instance's backup repository lives beside its database, under the SQLite run root (ADR 001, section 3). A spawn
// leaves it an empty directory, and Backup's default destination fails closed unless it is a git repository that
// ignores `data/`, so this scenario, which saves that default, makes it one.
export async function prepareNoBackupOverride(
  page: Page,
): Promise<DefaultBackupWorld> {
  await page.context().clearCookies();
  await login(page, currentIdentities().admin);
  expect(readLivePointer()?.["phase"]).toBe("sqlite_primary");
  const configPath = backupConfigPath();
  expect(existsSync(configPath)).toBe(false);
  const repository = path.join(
    sqliteRunRoot(),
    "instances",
    currentInstance().instanceId,
    "backup-repository",
  );
  initializeBackupRepository(repository);
  return { configPath, repository };
}
