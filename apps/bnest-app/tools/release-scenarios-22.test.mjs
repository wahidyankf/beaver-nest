import test, { beforeEach } from "node:test";

import {
  deploymentTempRoot,
  makeDeploymentPaths,
  recordingService,
  expectDeploymentFailure,
} from "./release-test-support-03.mjs";

import path from "node:path";

import { revision } from "./release-test-support-01.mjs";
import { systemdLog } from "./release-test-support-05.mjs";

import { writeFileSync, readFileSync, rmSync } from "node:fs";

import assert from "node:assert/strict";

import {
  createDeploymentTool,
  captureStdout,
} from "./release-test-support-02.mjs";

import {
  deploymentStateFor,
  deploymentStateOf,
  failure,
  fieldOf,
  parsedJson,
} from "./release-test-values.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

// BN-REL-09: deploy:rollback returns traffic to the previous slot or refuses.
// rollback promotes the previous slot; with none recorded the command stops.
// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: deploy:rollback returns traffic to the previous slot or refuses
function previousSlotRollbackScenario() {
  const root = deploymentTempRoot("deploy-rollback");
  const paths = makeDeploymentPaths(root);
  /** @type {string[][]} */
  const runs = [];
  const tool = createDeploymentTool({
    commandArguments: ["deploy:rollback"],
    deploymentRoot: root,
    paths,
    run: (command, args) => {
      runs.push([command, ...args]);
      return { status: 0, stdout: "" };
    },
    service: recordingService([]),
    spawnSync: (_command, args) => {
      if (args.includes("-w")) {
        return { status: 0, stdout: "200" };
      }
      return {
        status: 0,
        stdout: `HTTP/1.1 200 OK\r\nx-bnest-revision: ${revision}\r\n`,
      };
    },
    state: () => {
      /** @type {unknown} */
      let saved;
      try {
        saved = parsedJson(readFileSync(paths.state, "utf8"));
      } catch {
        return {
          ...deploymentStateFor("green", "new"),
          previousRevision: revision,
          previousSlot: "blue",
        };
      }
      return deploymentStateOf(saved);
    },
  });
  writeFileSync(
    path.join(paths.slots, "blue.json"),
    `${JSON.stringify({ revision })}\n`,
  );
  const printed = captureStdout(() => tool.dispatch("deploy:rollback"));
  assert.equal(fieldOf(parsedJson(printed), "activeSlot"), "blue");
  assert.ok(
    runs.some(
      ([command, ...args]) => command === "caddy" && args[0] === "reload",
    ),
    "rollback reloads Caddy for the previous slot",
  );
  rmSync(root, { force: true, recursive: true });
}

function noPreviousSlotRollbackScenario() {
  const root = deploymentTempRoot("deploy-rollback-none");
  const paths = makeDeploymentPaths(root);
  const tool = createDeploymentTool({
    commandArguments: ["deploy:rollback"],
    deploymentRoot: root,
    paths,
    run: () => ({ status: 0, stdout: "" }),
    service: recordingService([]),
    spawnSync: () => ({ status: 0, stdout: "" }),
    state: () => deploymentStateFor("blue", revision),
  });
  const error = expectDeploymentFailure(() => tool.dispatch("deploy:rollback"));
  assert.equal(
    failure(error).message,
    "No previous slot is available for rollback.",
  );
  rmSync(root, { force: true, recursive: true });
}

await test("deployment: rollback returns traffic to the previous slot or refuses", () => {
  // A previous slot exists and becomes active again.
  previousSlotRollbackScenario();

  // None exists and the command stops with the fixed line.
  noPreviousSlotRollbackScenario();
});
