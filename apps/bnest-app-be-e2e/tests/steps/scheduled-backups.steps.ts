import { createBdd } from "playwright-bdd";
import { prepareNoBackupOverride } from "../support/default-backup-destination";
import type { DefaultBackupWorld } from "../support/default-backup-destination";
import {
  expectDefaultBackupFolder,
  expectVerifiedResultWithoutPrivatePath,
  resolveDefaultDestination,
} from "../support/default-backup-results";
import {
  expectAtomicBackupConfig,
  expectOneSetupClaim,
  expectSavedFolderAndOneCheck,
  performScheduledBackup,
  prepareScheduledBackup,
} from "../support/scheduled-backups";
import type { ScheduledBackupWorld } from "../support/scheduled-backups";

// Trimmed from bnest-app-e2e's scheduled-backups.steps.ts to this
// project's owned, non-exempt scenarios ("A daily backup with no saved
// folder is written to the repository backup folder" and "Saving a backup
// folder confirms the save and queues one first check, however often it is
// submitted"); the contextual-schedules, deny-access, and typed-configuration
// scenarios moved to bnest-app-fe-e2e.
//
// @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: A daily backup with no saved folder is written to the repository backup folder
// @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: Saving a backup folder confirms the save and queues one first check, however often it is submitted

const { Given, Then, When } = createBdd();
let world: ScheduledBackupWorld = {};
let defaultWorld: DefaultBackupWorld = {};

Given("no backup override exists", async ({ page }) => {
  const prepared = await prepareNoBackupOverride(page);
  defaultWorld = { ...defaultWorld, ...prepared };
});

When("the daily backup runs", async ({ page }) => {
  const resolved = await resolveDefaultDestination(page);
  defaultWorld = { ...defaultWorld, ...resolved };
});

Then(
  "the backup and its receipt appear in the ignored repository folder and the receipt holds no private path",
  () => {
    expectDefaultBackupFolder(defaultWorld);
    expectVerifiedResultWithoutPrivatePath(defaultWorld);
  },
);

Given(
  "an administrator opened schedules and backups",
  async ({ page, $testInfo }) => {
    const prepared = await prepareScheduledBackup(
      page,
      "admin_opened_schedules",
      $testInfo,
    );
    world = { ...world, ...prepared };
  },
);

When("the administrator saves a safe backup override", async ({ page }) => {
  const saved = await performScheduledBackup(
    page,
    world,
    "save_backup_override",
  );
  world = { ...world, ...saved };
});

Then(
  "the page shows the saved confirmation, shows the folder when reopened, and one first verification runs for a double submit",
  async ({ page }) => expectSavedFolderAndOneCheck(page, world),
);
Then("Bnest stores the private backup configuration atomically", () => {
  expectAtomicBackupConfig(world);
});
Then("Bnest creates one idempotent setup claim for that destination", () => {
  expectOneSetupClaim(world);
});
