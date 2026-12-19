import test, { beforeEach } from "node:test";
import { writeFileSync } from "node:fs";
import { revision } from "./release-test-support-01.mjs";
import { systemdLog } from "./release-test-support-05.mjs";
import {
  prepareSlotScenario,
  promoteGreenScenario,
} from "./release-test-support-08.mjs";
import {
  refuseArgs,
  refuseMissingRevision,
  refusePromotions,
} from "./release-test-support-10.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

// BN-REL-07: deploy:prepare and deploy:promote take a blue or green slot.
// prepare installs the service and records the revision once ready;
// promote validates and reloads a Caddyfile, then records both slots.
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: deploy:prepare and deploy:promote take a blue or green slot
await test("deployment: prepare and promote take a blue or green slot", async () => {
  // `deploy:prepare` accepts blue and green and records the revision once the
  // slot is ready.
  for (const slot of ["blue", "green"]) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- withEnvironment swaps process.env, so each case must run alone
    await prepareSlotScenario(slot);
  }

  // `deploy:promote` validates and reloads a Caddyfile for the slot, then
  // records the previous slot and revision.
  promoteGreenScenario();

  // Any other value or a missing --slot is refused.
  for (const args of [
    ["deploy:prepare", "--slot", "teal", "--revision", revision],
    ["deploy:prepare", "--revision", revision],
    ["deploy:promote", "--slot", "teal"],
    ["deploy:promote"],
  ]) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- withEnvironment swaps process.env, so each case must run alone
    await refuseArgs(args);
  }

  // `deploy:prepare` without --revision is refused; promote refuses an already
  // active or unprepared slot.
  await refuseMissingRevision();
  refusePromotions();
});
