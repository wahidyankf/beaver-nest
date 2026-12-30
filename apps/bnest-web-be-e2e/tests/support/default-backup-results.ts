import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { DefaultBackupWorld } from "./default-backup-destination";
import { parseJsonRecord } from "../../../../libs/ts-test-support/src/e2e/json-object.mts";
import { readLivePointer } from "./sqlite-storage";

// The default-destination scenario's save over the live server, and the checks of the folder, the receipt and the
// last result that save left. default-backup-destination.ts prepares the scenario.

const backupScheduleKey = "prod-sqlite-backup-daily";

async function connected(page: Page): Promise<void> {
  return expect(page.locator("[data-phx-main]")).toHaveClass(/phx-connected/u);
}

function receiptNames(folder: string): string[] {
  return existsSync(folder)
    ? readdirSync(folder).filter((name) => name.endsWith(".receipt.json"))
    : [];
}

// The schedules page resolves the destination as it mounts and renders it in the override field. Saving that folder
// unchanged queues the first verified backup into it, which is awaited as a new receipt in the rendered folder and
// the backup schedule's last result after a reload. A rendered folder outside the marked test data root is never read.
export async function resolveDefaultDestination(
  page: Page,
): Promise<DefaultBackupWorld> {
  await page.goto("/admin/settings/schedules");
  await connected(page);
  const folder = await page
    .getByLabel("Private destination override")
    .inputValue();
  const readable = folder.startsWith(
    path.join(os.homedir(), "bnest/data/test") + path.sep,
  );
  const before = readable ? receiptNames(folder) : [];
  await page
    .getByRole("button", { name: "Save and create first backup" })
    .click();
  await expect(page.getByText(/first verification was queued/u)).toBeVisible();

  let written: Pick<DefaultBackupWorld, "marker" | "receipts"> = {};
  if (readable) {
    const created = (): string[] =>
      receiptNames(folder).filter((name) => !before.includes(name));
    await expect.poll(() => created().length, { timeout: 60_000 }).toBe(1);
    const receipts = created().map((name) =>
      readFileSync(path.join(folder, name), "utf8"),
    );
    const marker = parseJsonRecord(
      readFileSync(path.join(folder, ".bnest-backup-root.json"), "utf8"),
      "the backup root marker",
    );
    written = { marker, receipts };
  }

  await page.reload();
  await connected(page);
  const lastResult = await page
    .locator(`article[data-schedule-key="${backupScheduleKey}"] dl > div`)
    .filter({ has: page.locator("dt", { hasText: "Last result" }) })
    .locator("dd")
    .textContent();
  return {
    ...written,
    lastResult: lastResult?.trim(),
    renderedDirectory: folder,
  };
}

function required<T>(value: T | undefined, name: string): T {
  if (value === undefined) {
    throw new Error(`missing ${name}`);
  }
  return value;
}

// The rendered folder is the instance repository's `data/backup`, and that repository's git ignore rule covers it.
export function expectDefaultBackupFolder(world: DefaultBackupWorld): void {
  const repository = required(world.repository, "default repository");
  const expected = path.join(repository, "data", "backup");
  expect(world.renderedDirectory).toBe(expected);
  expect(expected.startsWith(`${process.cwd()}/`)).toBe(false);
  const ignored = spawnSync(
    "git",
    ["-C", repository, "check-ignore", "-q", "data/backup"],
    { encoding: "utf8" },
  );
  expect(ignored.status, ignored.stderr).toBe(0);
}

function defaultFolder(world: DefaultBackupWorld): string {
  return path.join(
    required(world.repository, "default repository"),
    "data",
    "backup",
  );
}

function runtimeRoot(): string {
  const root = process.env["BNEST_E2E_RUNTIME_ROOT"];
  if (root === undefined || root === "") {
    throw new Error("missing marked E2E runtime root");
  }
  return root;
}

// The run's receipt is the default destination's setup run, proved, and neither the repository, the backup folder,
// the live database, the runtime root nor the home directory appears in its bytes.
export function expectVerifiedResultWithoutPrivatePath(
  world: DefaultBackupWorld,
): void {
  expect(world.lastResult).toBe("Verified");
  const marker = required(world.marker, "backup marker");
  const pointer = readLivePointer();
  const privatePaths = [
    required(world.repository, "default repository"),
    defaultFolder(world),
    path.join(
      String(pointer?.["databaseDirectory"]),
      String(pointer?.["databaseFilename"]),
    ),
    runtimeRoot(),
    os.homedir(),
  ];
  const receipts = required(world.receipts, "default receipts");
  expect(receipts).toHaveLength(1);
  for (const bytes of receipts) {
    const receipt = parseJsonRecord(bytes, "the backup receipt");
    expect(receipt["destinationId"]).toBe(marker["destinationId"]);
    expect(receipt["claimKey"]).toBe(
      `setup:${String(marker["destinationId"])}`,
    );
    expect(receipt["quickCheck"]).toBe("ok");
    for (const privatePath of privatePaths) {
      expect(bytes).not.toContain(privatePath);
    }
  }
}
