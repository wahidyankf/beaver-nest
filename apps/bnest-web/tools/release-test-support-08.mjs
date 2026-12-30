import { captureStdout } from "./release-test-support-02.mjs";
import { createDeploymentTool } from "./deployment.mjs";
import { revision } from "./release-test-support-01.mjs";
import {
  completeDeployEnv,
  deploymentSecrets,
  deploymentTempRoot,
  isolatedDeploymentTool,
  makeDeploymentPaths,
  recordingService,
} from "./release-test-support-03.mjs";
import { withEnvironment } from "./release-test-support-06.mjs";
import {
  asText,
  deploymentStateFor,
  deploymentStateOf,
  fieldOf,
  parsedJson,
} from "./release-test-values.mjs";
import assert from "node:assert/strict";

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import nodePath from "node:path";

// The readiness probe asks for the status code with -w and the headers with -D, so this
// double answers each shape the tool asks for.
/**
 * @param {string} command
 * @param {readonly string[]} args
 * @returns {{ status: number, stdout: string }}
 */
export const curlReady = (command, args) => {
  assert.equal(command, "curl");
  if (args.includes("-w")) {
    return { status: 0, stdout: "200" };
  }
  return {
    status: 0,
    stdout: `HTTP/1.1 200 OK\r\nx-bnest-revision: ${revision}\r\n`,
  };
};

/**
 * @param {string} _command
 * @param {readonly string[]} args
 * @returns {{ status: number, stdout: string }}
 */
export const curlPromoted = (_command, args) => {
  if (args.includes("-w")) {
    return { status: 0, stdout: "200" };
  }
  return {
    status: 0,
    stdout: "HTTP/1.1 200 OK\r\nx-bnest-revision: new-revision\r\n",
  };
};

/**
 * The deploy:prepare tool for one slot. Every seam records into the given logs.
 * @param {string} slot
 * @param {string} root
 * @param {ReturnType<typeof makeDeploymentPaths>} paths
 * @param {{ command: string, args: readonly string[], env?: Record<string, string | undefined> | undefined }[]} runs
 * @param {string[]} reads
 * @param {(string | unknown[])[]} serviceCalls
 * @returns {import("./deployment-context.mjs").DeploymentTool}
 */
function preparingTool(slot, root, paths, runs, reads, serviceCalls) {
  return createDeploymentTool({
    commandArguments: [
      "deploy:prepare",
      "--slot",
      slot,
      "--revision",
      revision,
    ],
    deploymentRoot: root,
    paths,
    readFileSync: (path, encoding) => {
      reads.push(path);
      return readFileSync(path, encoding);
    },
    /**
     * @param {string} command
     * @param {readonly string[]} args
     * @param {{ env?: Record<string, string | undefined> | undefined }} [options]
     * @returns {{ status: number, stdout: string }}
     */
    run: (command, args, options = {}) => {
      runs.push({ args, command, env: options.env });
      return { status: 0, stdout: "" };
    },
    service: recordingService(serviceCalls),
    spawnSync: curlReady,
  });
}

/**
 * Checks what a prepared slot installed and recorded.
 * @param {string} slot
 * @param {ReturnType<typeof makeDeploymentPaths>} paths
 * @param {(string | unknown[])[]} serviceCalls
 * @param {{ command: string, args: readonly string[] }[]} runs
 */
function assertPrepared(slot, paths, serviceCalls, runs) {
  const installed = serviceCalls.find((call) => call[0] === "install-slot");
  assert.deepEqual(installed?.[1], slot);
  assert.equal(fieldOf(installed[2], "revision"), revision);
  assert.equal(fieldOf(installed[2], "productionHost"), "service.example");
  assert.deepEqual(
    JSON.parse(
      readFileSync(nodePath.join(paths.slots, `${slot}.json`), "utf8"),
    ),
    {
      revision,
    },
  );
  assert.equal(runs.length, 0);
}

/**
 * Prepares one slot: the install and the recorded revision, then no run.
 * @param {string} slot
 */
export async function prepareSlotScenario(slot) {
  /** @type {{ command: string, args: readonly string[], env?: Record<string, string | undefined> | undefined }[]} */
  const runs = [];
  /** @type {string[]} */
  const reads = [];
  /** @type {(string | unknown[])[]} */
  const serviceCalls = [];
  const { root, paths } = isolatedDeploymentTool({
    commandArguments: [
      "deploy:prepare",
      "--slot",
      slot,
      "--revision",
      revision,
    ],
    reads,
    runs,
    serviceCalls,
  });
  const secrets = deploymentSecrets(root);
  const ready = preparingTool(slot, root, paths, runs, reads, serviceCalls);
  mkdirSync(nodePath.join(root, "releases", revision), { recursive: true });
  await withEnvironment(completeDeployEnv(root, secrets), () =>
    captureStdout(() => ready.dispatch("deploy:prepare")),
  );
  assertPrepared(slot, paths, serviceCalls, runs);
  rmSync(root, { force: true, recursive: true });
}

/**
 * The deploy:promote tool for the green slot. Its state is file-backed like production.
 * @param {string} root
 * @param {ReturnType<typeof makeDeploymentPaths>} paths
 * @param {{ command: string, args: readonly string[] }[]} runs
 * @param {string[]} reads
 * @param {(string | unknown[])[]} serviceCalls
 * @returns {import("./deployment-context.mjs").DeploymentTool}
 */
function promotingTool(root, paths, runs, reads, serviceCalls) {
  return createDeploymentTool({
    commandArguments: ["deploy:promote", "--slot", "green"],
    deploymentRoot: root,
    paths,
    readFileSync: (path, encoding) => {
      reads.push(path);
      return readFileSync(path, encoding);
    },
    run: (command, args) => {
      runs.push({ args, command });
      return { status: 0, stdout: "" };
    },
    service: recordingService(serviceCalls),
    spawnSync: curlPromoted,
    // File-backed like production: promote writes the state file, then the
    // status read sees the routed slot instead of a stale double.
    state: () => {
      /** @type {unknown} */
      let saved;
      try {
        saved = parsedJson(readFileSync(paths.state, "utf8"));
      } catch {
        return deploymentStateFor("blue", revision);
      }
      return deploymentStateOf(saved);
    },
  });
}

/**
 * Checks the status that a promotion prints and the Caddy config it wrote.
 * @param {unknown} status
 * @param {{ args: readonly string[] }[]} runs
 * @param {ReturnType<typeof makeDeploymentPaths>} paths
 */
function assertPromotedStatus(status, runs, paths) {
  assert.equal(fieldOf(status, "activeSlot"), "green");
  assert.equal(fieldOf(status, "activeRevision"), "new-revision");
  assert.equal(fieldOf(status, "previousSlot"), "blue");
  assert.equal(fieldOf(status, "previousRevision"), revision);
  assert.equal(fieldOf(status, "probe"), "/health/ready");
  assert.equal(fieldOf(status, "caddyReady"), true);
  assert.equal(fieldOf(status, "httpStatus"), "200");
  assert.match(
    readFileSync(paths.config, "utf8"),
    /reverse_proxy 127\.0\.0\.1:4001/u,
  );
  // Promotion runs at least two caddy commands that name a config file.
  const minimumConfigCalls = 2;
  const configCalls = runs.filter(({ args }) => args.includes("--config"));
  assert.ok(configCalls.length >= minimumConfigCalls);
  for (const { args } of configCalls) {
    assert.equal(
      nodePath.dirname(asText(args[args.indexOf("--config") + 1])),
      nodePath.dirname(paths.config),
    );
  }
}

/**
 * Promotes the prepared green slot and checks the status it prints.
 */
export function promoteGreenScenario() {
  /** @type {{ command: string, args: readonly string[], env?: Record<string, string | undefined> | undefined }[]} */
  const runs = [];
  /** @type {string[]} */
  const reads = [];
  /** @type {(string | unknown[])[]} */
  const serviceCalls = [];
  const root = deploymentTempRoot("deploy-promote");
  const paths = makeDeploymentPaths(root);
  const tool = promotingTool(root, paths, runs, reads, serviceCalls);
  writeFileSync(
    nodePath.join(paths.slots, "green.json"),
    `${JSON.stringify({ revision: "new-revision" })}\n`,
  );
  const printed = captureStdout(() => tool.dispatch("deploy:promote"));
  assertPromotedStatus(parsedJson(printed), runs, paths);
  rmSync(root, { force: true, recursive: true });
}
