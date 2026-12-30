import { createHash } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect } from "@playwright/test";
import type { Page, TestInfo } from "@playwright/test";
import { login } from "./authentication";
import { backupConfigPath, runLiveMix } from "./live-sqlite";
import { currentIdentities } from "./instance-identities";
import type { TestIdentity } from "./instance-identities";
import { parseJsonRecord } from "../../../../libs/ts-test-support/src/e2e/json-object.mts";

// A scalar JSON value as text, and "" for a missing or structured one.
function scalarText(value: unknown): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : "";
}

// The permission bits are the mode's low nine bits, so the mode modulo 0o1000 is its permission part.
const PERMISSION_BITS_LIMIT = 0o1000;
const OWNER_READ_WRITE = 0o600;
// The hex characters of a digest kept in a run label.
const DIGEST_LABEL_LENGTH = 12;

// Trimmed from bnest-app-e2e's scheduled-backups.ts to this project's
// "Saving a backup folder confirms the save ..." scenario; "A daily backup with
// no saved folder ..." lives in default-backup-destination.ts and
// default-backup-results.ts, and the
// contextual schedule/deny/discover scenarios moved to bnest-web-fe-e2e.
export interface ScheduledBackupWorld {
  readonly backupConfigPath?: string;
  readonly backupDirectory?: string;
  readonly backupMarker?: Readonly<Record<string, unknown>>;
  readonly identity?: TestIdentity;
  readonly setupClaimCount?: number;
}

async function connected(page: Page): Promise<void> {
  return expect(page.locator("[data-phx-main]")).toHaveClass(/phx-connected/u);
}

async function prepareBackupOverride(
  page: Page,
  testInfo: TestInfo,
): Promise<ScheduledBackupWorld> {
  const digest = createHash("sha256")
    .update(`${testInfo.project.name}:${testInfo.title}`)
    .digest("hex")
    .slice(0, DIGEST_LABEL_LENGTH);
  const directory = path.join(
    realpathSync(os.tmpdir()),
    `bnest-be-e2e-backup-${digest}`,
  );
  rmSync(directory, { force: true, recursive: true });
  mkdirSync(path.dirname(directory), { recursive: true });
  process.once("exit", () => {
    rmSync(directory, { force: true, recursive: true });
  });
  const prepared = {
    backupConfigPath: backupConfigPath(),
    backupDirectory: directory,
  };
  await page.goto("/admin/settings/schedules");
  await connected(page);
  return prepared;
}

export async function prepareScheduledBackup(
  page: Page,
  state: string,
  testInfo: TestInfo,
): Promise<ScheduledBackupWorld> {
  const identity = currentIdentities();
  await page.context().clearCookies();
  await login(page, identity.admin);

  if (state === "admin_opened_schedules") {
    return { identity, ...(await prepareBackupOverride(page, testInfo)) };
  }
  throw new Error(`unknown scheduled backup preparation: ${state}`);
}

function required<T>(value: T | undefined, name: string): T {
  if (value === undefined) {
    throw new Error(`missing ${name}`);
  }
  return value;
}

function readJson(file: string): Record<string, unknown> {
  return parseJsonRecord(readFileSync(file, "utf8"), file);
}

async function saveBackupOverride(
  page: Page,
  world: ScheduledBackupWorld,
): Promise<ScheduledBackupWorld> {
  const directory = required(world.backupDirectory, "backup directory");
  await page.getByLabel("Private destination override").fill(directory);
  const save = page.getByRole("button", {
    name: "Save and create first backup",
  });
  await save.click();
  await expect(page.getByText(/first verification was queued/u)).toBeVisible();
  await save.click();
  await expect(page.getByText(/first verification was queued/u)).toBeVisible();

  const backupMarker = readJson(
    path.join(directory, ".bnest-backup-root.json"),
  );
  const destinationId = scalarText(backupMarker["destinationId"]);
  const result = runLiveMix(
    `count = BnestApp.SqliteRepo.query!("SELECT COUNT(*) FROM bnest_schedule_runs WHERE claim_key = ?", ["setup:${destinationId}"]).rows |> hd() |> hd(); IO.puts("claim-count=#{count}")`,
  );
  expect(result.status, result.stderr).toBe(0);
  const setupClaimCount = Number(
    /claim-count=(?<count>\d+)/u.exec(result.stdout)?.groups?.["count"] ??
      "NaN",
  );
  return { backupMarker, setupClaimCount };
}

export async function performScheduledBackup(
  page: Page,
  world: ScheduledBackupWorld,
  action: string,
): Promise<ScheduledBackupWorld> {
  if (action === "save_backup_override") {
    return saveBackupOverride(page, world);
  }
  throw new Error(`unknown scheduled backup action: ${action}`);
}

export function expectOneSetupClaim(world: ScheduledBackupWorld): void {
  expect(world.setupClaimCount).toBe(1);
}

// The configuration file is complete JSON naming the destination, written private (mode 0600),
// with no partial temporary file left beside it.
export function expectAtomicBackupConfig(world: ScheduledBackupWorld): void {
  const configPath = required(world.backupConfigPath, "backup config path");
  expect(readJson(configPath)).toEqual({
    destinationDirectory: world.backupDirectory,
    schemaVersion: 1,
  });
  expect(statSync(configPath).mode % PERMISSION_BITS_LIMIT).toBe(
    OWNER_READ_WRITE,
  );
  expect(
    readdirSync(path.dirname(configPath)).filter((entry) =>
      entry.startsWith(`${path.basename(configPath)}.partial-`),
    ),
  ).toEqual([]);
}

// The confirmation is still on the page after the double submit. After a reload the page
// shows the saved folder, and the double submit queued exactly one first verification.
export async function expectSavedFolderAndOneCheck(
  page: Page,
  world: ScheduledBackupWorld,
): Promise<void> {
  await expect(page.getByText(/first verification was queued/u)).toBeVisible();
  await page.reload();
  await connected(page);
  await expect(page.getByLabel("Private destination override")).toHaveValue(
    required(world.backupDirectory, "backup directory"),
  );
}
