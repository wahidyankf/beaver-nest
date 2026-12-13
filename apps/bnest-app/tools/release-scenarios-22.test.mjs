import test, { beforeEach } from "node:test";

import {
  deploymentTempRoot,
  makeDeploymentPaths,
  recordingService,
  expectDeploymentFailure,
} from "./release-test-support-03.mjs";

import { join } from "node:path";

import { revision } from "./release-test-support-01.mjs";
import { systemdLog } from "./release-test-support-05.mjs";

import { writeFileSync, readFileSync, rmSync } from "node:fs";

import assert from "node:assert/strict";

import {
  createDeploymentTool,
  captureStdout,
} from "./release-test-support-02.mjs";

import { deploymentStateFor, failure } from "./release-test-values.mjs";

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
    paths,
    deploymentRoot: root,
    service: recordingService([]),
    run: (command, args) => {
      runs.push([command, ...args]);
      return { status: 0, stdout: "" };
    },
    spawnSync: (_command, args) => {
      if (args.includes("-w")) return { status: 0, stdout: "200" };
      return {
        status: 0,
        stdout: `HTTP/1.1 200 OK\r\nx-bnest-revision: ${revision}\r\n`,
      };
    },
    state: () => {
      try {
        return JSON.parse(readFileSync(paths.state, "utf8"));
      } catch {
        return {
          activeSlot: "green",
          activeRevision: "new",
          previousSlot: "blue",
          previousRevision: revision,
        };
      }
    },
  });
  writeFileSync(
    join(paths.slots, "blue.json"),
    `${JSON.stringify({ revision })}\n`,
  );
  const printed = captureStdout(() => tool.dispatch("deploy:rollback"));
  assert.equal(JSON.parse(printed).activeSlot, "blue");
  assert.ok(
    runs.some(
      ([command, ...args]) => command === "caddy" && args[0] === "reload",
    ),
    "rollback reloads Caddy for the previous slot",
  );
  rmSync(root, { recursive: true, force: true });
}

function noPreviousSlotRollbackScenario() {
  const root = deploymentTempRoot("deploy-rollback-none");
  const paths = makeDeploymentPaths(root);
  const tool = createDeploymentTool({
    commandArguments: ["deploy:rollback"],
    paths,
    deploymentRoot: root,
    service: recordingService([]),
    run: () => ({ status: 0, stdout: "" }),
    spawnSync: () => ({ status: 0, stdout: "" }),
    state: () => deploymentStateFor("blue", revision),
  });
  const error = expectDeploymentFailure(() => tool.dispatch("deploy:rollback"));
  assert.equal(
    failure(error).message,
    "No previous slot is available for rollback.",
  );
  rmSync(root, { recursive: true, force: true });
}

test("deployment: rollback returns traffic to the previous slot or refuses", () => {
  // A previous slot exists and becomes active again.
  previousSlotRollbackScenario();

  // None exists and the command stops with the fixed line.
  noPreviousSlotRollbackScenario();
});
