import assert from "node:assert/strict";
import {
  captureStderr,
  completeDeployEnv,
  deploymentSecrets,
  deploymentTempRoot,
  expectDeploymentFailure,
  isolatedDeploymentTool,
  makeDeploymentPaths,
  recordingService,
} from "./release-test-support-03.mjs";
import { createDeploymentTool } from "./deployment.mjs";
import { revision } from "./release-test-support-01.mjs";
import { withEnvironment } from "./release-test-support-06.mjs";
import { asText, deploymentStateFor, failure } from "./release-test-values.mjs";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * A deploy command with a slot that is not blue or green, or no slot, is refused.
 * @param {readonly string[]} args
 */
export async function refuseArgs(args) {
  /** @type {{ command: string, args: readonly string[], env?: Record<string, string | undefined> | undefined }[]} */
  const runs = [];
  /** @type {string[]} */
  const reads = [];
  /** @type {unknown[]} */
  /** @type {(string | unknown[])[]} */
  const serviceCalls = [];
  const { tool, root } = isolatedDeploymentTool({
    commandArguments: args,
    reads,
    runs,
    serviceCalls,
  });
  const secrets = deploymentSecrets(root);
  const captured = await withEnvironment(completeDeployEnv(root, secrets), () =>
    captureStderr(() =>
      expectDeploymentFailure(() => tool.dispatch(asText(args[0]))),
    ),
  );
  assert.match(
    asText(captured),
    /^bnest deployment: --slot must be blue or green\.\n$/u,
  );
  assert.equal(runs.length, 0);
  assert.equal(serviceCalls.length, 0);
  rmSync(root, { force: true, recursive: true });
}

/**
 * `deploy:prepare` without --revision is refused.
 */
export async function refuseMissingRevision() {
  /** @type {{ command: string, args: readonly string[], env?: Record<string, string | undefined> | undefined }[]} */
  const runs = [];
  /** @type {string[]} */
  const reads = [];
  /** @type {(string | unknown[])[]} */
  const serviceCalls = [];
  const { tool, root } = isolatedDeploymentTool({
    commandArguments: ["deploy:prepare", "--slot", "blue"],
    reads,
    runs,
    serviceCalls,
  });
  const secrets = deploymentSecrets(root);
  const missing = await withEnvironment(completeDeployEnv(root, secrets), () =>
    expectDeploymentFailure(() => tool.dispatch("deploy:prepare")),
  );
  assert.equal(
    failure(missing).message,
    "--revision is required; run release:build first.",
  );
  rmSync(root, { force: true, recursive: true });
}

/**
 * Promotion refuses an already active slot and an unprepared one.
 */
export function refusePromotions() {
  const root = deploymentTempRoot("deploy-promote-refuse");
  const paths = makeDeploymentPaths(root);
  const tool = createDeploymentTool({
    commandArguments: ["deploy:promote", "--slot", "blue"],
    deploymentRoot: root,
    paths,
    run: () => ({ status: 0, stdout: "" }),
    service: recordingService([]),
    spawnSync: () => ({ status: 0, stdout: `x-bnest-revision: ${revision}` }),
    state: () => deploymentStateFor("blue", revision),
  });
  writeFileSync(
    path.join(paths.slots, "blue.json"),
    `${JSON.stringify({ revision })}\n`,
  );
  const active = expectDeploymentFailure(() => tool.dispatch("deploy:promote"));
  assert.equal(failure(active).message, "blue is already active.");
  const unprepared = createDeploymentTool({
    commandArguments: ["deploy:promote", "--slot", "green"],
    deploymentRoot: root,
    paths,
    run: () => ({ status: 0, stdout: "" }),
    service: recordingService([]),
    spawnSync: () => ({ status: 0, stdout: "" }),
    state: () => deploymentStateFor("blue", revision),
  });
  const missing = expectDeploymentFailure(() =>
    unprepared.dispatch("deploy:promote"),
  );
  assert.equal(failure(missing).message, "green has not been prepared.");
  rmSync(root, { force: true, recursive: true });
}
