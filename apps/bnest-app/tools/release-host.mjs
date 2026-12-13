// The machine-facing host that executeRelease drives. Each method delegates to the module that
// owns its step, so the orchestration sees one interface and the step bodies sit beside their peers.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { join } from "node:path";

import {
  applicationRoot,
  deploymentTool,
  requiredOrigin,
  requiredPath,
  requiredValue,
} from "./release-config.mjs";
import { ReleaseError } from "./release-errors.mjs";
import {
  assertActiveHealth,
  assertCapacity,
  assertPorts,
  assertReleaseSource,
} from "./release-assertions.mjs";
import { build } from "./release-build.mjs";
import { acquireLock, releaseLock } from "./release-lock.mjs";
import { proveMigration } from "./release-manifest.mjs";
import { preflight } from "./release-preflight.mjs";
// oxlint-disable-next-line import/max-dependencies -- the scenario composes several doubles, and one import per double keeps each seam visible
import { runGates } from "./release-gates.mjs";
import { retainArtifacts } from "./release-retention.mjs";
import { settled } from "./release-errors.mjs";
import {
  convergeAfterDrain,
  drainAndCleanup,
  proveRouted,
} from "./release-cutover.mjs";
import {
  startResourceMonitor,
  stopResourceMonitor,
} from "./release-resource-monitor.mjs";
import {
  activate,
  discardArtifact,
  discardCandidate,
  prepareCandidate,
  recoverActivation,
  rollback,
  verifyCandidateRevision,
} from "./release-slots.mjs";

export class MachineHost {
  /**
   * @param {Record<string, string | undefined>} [environment]
   */
  constructor(environment = process.env) {
    /** @type {Record<string, string | undefined>} */
    this.environment = environment;
    /** @type {string} */
    this.deploymentRoot = requiredPath(environment, "BNEST_DEPLOY_ROOT");
    /** @type {string} */
    this.productionOrigin = requiredOrigin(
      environment,
      "BNEST_PRODUCTION_ORIGIN",
    );
    /** @type {string} */
    this.lockPath = join(this.deploymentRoot, "release.lock");
    /** @type {string} */
    this.queuePath = join(this.deploymentRoot, "release-queue.json");
    /** @type {string} */
    this.logsPath = join(this.deploymentRoot, "logs");
    /** @type {string} */
    this.manifestsPath = join(this.deploymentRoot, "manifests");
    /** @type {boolean} */
    this.lockOwned = false;
    /** @type {string | null} */
    this.logPath = null;
    /** @type {import("node:child_process").ChildProcess | null} */
    this.resourceMonitor = null;
    /** @type {string | null} */
    this.resourceSummaryPath = null;
    /** @type {string} */
    this.hippoBinary = requiredValue(environment, "HIPPO_BIN");
  }

  /**
   * @param {string | undefined} requestedRevision
   */
  preflight(requestedRevision) {
    return settled(() => preflight(this, requestedRevision));
  }

  /**
   * @param {string} revision
   * @param {import("./release-gates.mjs").GateStep[]} manifest
   */
  runGates(revision, manifest) {
    return settled(() => runGates(this, revision, manifest));
  }

  /**
   * @param {string} revision
   * @param {string[]} evidenceIds
   */
  build(revision, evidenceIds) {
    return settled(() => build(this, revision, evidenceIds));
  }

  /**
   * @param {string} revision
   */
  proveMigration(revision) {
    return settled(() => proveMigration(this, revision));
  }

  /**
   * @param {string} slot
   * @param {string} revision
   */
  prepareCandidate(slot, revision) {
    return settled(() => prepareCandidate(this, slot, revision));
  }

  /**
   * @param {string} slot
   * @param {string} revision
   */
  verifyCandidateRevision(slot, revision) {
    return verifyCandidateRevision(this, slot, revision);
  }

  /**
   * @param {string} slot
   */
  activate(slot) {
    return settled(() => activate(this, slot));
  }

  /**
   * @param {string} slot
   */
  discardCandidate(slot) {
    return settled(() => discardCandidate(this, slot));
  }

  /**
   * @param {string} revision
   */
  discardArtifact(revision) {
    return settled(() => discardArtifact(this, revision));
  }

  /**
   * @param {string} priorSlot
   * @param {string} candidateSlot
   */
  recoverActivation(priorSlot, candidateSlot) {
    return recoverActivation(this, priorSlot, candidateSlot);
  }

  /**
   * @param {string} revision
   */
  proveRouted(revision) {
    return settled(() => proveRouted(this, revision));
  }

  /**
   * @param {string} priorSlot
   * @param {string} revision
   * @param {number} [drainMs]
   */
  drainAndCleanup(priorSlot, revision, drainMs) {
    return drainAndCleanup(this, priorSlot, revision, drainMs);
  }

  /**
   * @param {string} revision
   */
  convergeAfterDrain(revision) {
    return settled(() => convergeAfterDrain(this, revision));
  }

  rollback() {
    return settled(() => rollback(this));
  }

  releaseLock() {
    return settled(() => releaseLock(this));
  }

  /**
   * @param {string} revision
   */
  startResourceMonitor(revision) {
    return startResourceMonitor(this, revision);
  }

  /**
   * @param {boolean} [required]
   */
  stopResourceMonitor(required = false) {
    return stopResourceMonitor(this, required);
  }

  /**
   * @param {string} revision
   */
  acquireLock(revision) {
    return acquireLock(this, revision);
  }

  /**
   * @param {string} command
   * @param {string[]} [commandArguments]
   * @param {Record<string, string>} [extraEnvironment]
   */
  deployment(command, commandArguments = [], extraEnvironment = {}) {
    return this.run("node", [deploymentTool, command, ...commandArguments], {
      cwd: applicationRoot,
      category: "configuration",
      env: { ...this.environment, ...extraEnvironment },
    });
  }

  /**
   * Runs a command, logs its output, and throws a ReleaseError for a failed run.
   * @param {string} command
   * @param {string[]} commandArguments
   * @param {{ cwd?: string, env?: Record<string, string | undefined>, category?: string }} [options]
   */
  run(command, commandArguments, options = {}) {
    const spawned = spawnSync(command, commandArguments, {
      cwd: options.cwd ?? applicationRoot,
      env: options.env ?? this.environment,
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
    });
    this.log(
      `${command} ${commandArguments.join(" ")}\n${spawned.stdout ?? ""}\n${spawned.stderr ?? ""}`,
    );
    if (spawned.error) throw spawned.error;
    if (spawned.status !== 0)
      throw new ReleaseError(
        options.category ?? "preflight",
        `${command} failed`,
      );
    return spawned;
  }

  /**
   * @param {string} message
   */
  log(message) {
    if (this.logPath) appendFileSync(this.logPath, `${message}\n`, "utf8");
  }

  assertCapacity() {
    return assertCapacity(this);
  }

  /**
   * @param {string} activeSlot
   */
  assertPorts(activeSlot) {
    return assertPorts(activeSlot);
  }

  assertActiveHealth() {
    return assertActiveHealth(this);
  }

  /**
   * @param {string} [expectedRevision]
   */
  assertReleaseSource(expectedRevision) {
    return assertReleaseSource(expectedRevision);
  }

  /**
   * @param {string} activeRevision
   */
  retainArtifacts(activeRevision) {
    return retainArtifacts(this, activeRevision);
  }
}
