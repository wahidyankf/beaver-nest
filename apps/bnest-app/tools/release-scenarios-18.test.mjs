import test, { beforeEach } from "node:test";
import { revision, toolSource } from "./release-test-support-01.mjs";
import { systemdLog } from "./release-test-support-05.mjs";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { ReleaseError, refuseRemovedMode } from "./release.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

await test("deploy:prepare accepts no family-chat flag key", () => {
  // The room and its replies ship in every slot, so there is no flag to
  // thread: neither the orchestrator nor either service adapter may parse,
  // forward, or emit a family-chat environment key.
  const source = toolSource(
    "deployment.mjs",
    "deployment-slots.mjs",
    "deployment-release.mjs",
    "launchd.mjs",
    "systemd.mjs",
  );
  assert.doesNotMatch(source, /family-chat-enabled/u);
  assert.doesNotMatch(source, /familyChatEnabled/u);
  assert.doesNotMatch(source, /familyChatReplyEnabled/u);
  assert.doesNotMatch(source, /BNEST_FAMILY_CHAT/u);
});

await test("refuses the removed --mode flag before any host is built", () => {
  assert.doesNotThrow(() => refuseRemovedMode(["--revision", revision]));
  assert.throws(
    () => refuseRemovedMode(["--mode", "compatibility"]),
    (error) =>
      error instanceof ReleaseError &&
      error.category === "configuration" &&
      /--mode.*removed/u.test(error.message),
  );
});

await test("refuses every spelling of the removed --mode flag, including the = form", () => {
  for (const argv of [
    ["--mode"],
    ["--mode=experience"],
    ["--mode=compatibility"],
    ["--mode="],
    ["--mode", "compatibility"],
  ]) {
    assert.throws(
      () => refuseRemovedMode(argv),
      (error) =>
        error instanceof ReleaseError &&
        error.category === "configuration" &&
        /--mode.*removed/u.test(error.message),
      argv.join(" "),
    );
  }
});
