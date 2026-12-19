// The machine-facing host that executeRelease drives. Each method delegates to the module that
// owns its step, so the orchestration sees one interface and the step bodies sit beside their peers.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import path from "node:path";

import {
  applicationRoot,
  deploymentTool,
  requiredOrigin,
  requiredPath,
  requiredValue,
} from "./release-config.mjs";
import { ReleaseError, settled } from "./release-errors.mjs";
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

// Command output is buffered up to this many mebibytes.
const maxOutputMebibytes = 20;
const mebibyte = 1_048_576;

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
    this.lockPath = path.join(this.deploymentRoot, "release.lock");
    /** @type {string} */
    this.queuePath = path.join(this.deploymentRoot, "release-queue.json");
    /** @type {string} */
    this.logsPath = path.join(this.deploymentRoot, "logs");
    /** @type {string} */
    this.manifestsPath = path.join(this.deploymentRoot, "manifests");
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
   * @returns {Promise<Awaited<ReturnType<typeof preflight>>>}
   */
  preflight(requestedRevision) {
    return settled(() => preflight(this, requestedRevision));
  }

  /**
   * @param {string} revision
   * @param {import("./release-gates.mjs").GateStep[]} manifest
   * @returns {Promise<Awaited<ReturnType<typeof runGates>>>}
   */
  runGates(revision, manifest) {
    return settled(() => runGates(this, revision, manifest));
  }

  /**
   * @param {string} revision
   * @param {string[]} evidenceIds
   * @returns {Promise<Awaited<ReturnType<typeof build>>>}
   */
  build(revision, evidenceIds) {
    return settled(() => build(this, revision, evidenceIds));
  }

  /**
   * @param {string} revision
   * @returns {Promise<Awaited<ReturnType<typeof proveMigration>>>}
   */
  proveMigration(revision) {
    return settled(() => proveMigration(this, revision));
  }

  /**
   * @param {string} slot
   * @param {string} revision
   * @returns {Promise<Awaited<ReturnType<typeof prepareCandidate>>>}
   */
  prepareCandidate(slot, revision) {
    return settled(() => prepareCandidate(this, slot, revision));
  }

  /**
   * @param {string} slot
   * @param {string} revision
   * @returns {ReturnType<typeof verifyCandidateRevision>}
   */
  verifyCandidateRevision(slot, revision) {
    return verifyCandidateRevision(this, slot, revision);
  }

  /**
   * @param {string} slot
   * @returns {Promise<Awaited<ReturnType<typeof activate>>>}
   */
  activate(slot) {
    return settled(() => activate(this, slot));
  }

  /**
   * @param {string} slot
   * @returns {Promise<Awaited<ReturnType<typeof discardCandidate>>>}
   */
  discardCandidate(slot) {
    return settled(() => discardCandidate(this, slot));
  }

  /**
   * @param {string} revision
   * @returns {Promise<Awaited<ReturnType<typeof discardArtifact>>>}
   */
  discardArtifact(revision) {
    return settled(() => discardArtifact(this, revision));
  }

  /**
   * @param {string} priorSlot
   * @param {string} candidateSlot
   * @returns {ReturnType<typeof recoverActivation>}
   */
  recoverActivation(priorSlot, candidateSlot) {
    return recoverActivation(this, priorSlot, candidateSlot);
  }

  /**
   * @param {string} revision
   * @returns {Promise<Awaited<ReturnType<typeof proveRouted>>>}
   */
  proveRouted(revision) {
    return settled(() => proveRouted(this, revision));
  }

  /**
   * @param {string} priorSlot
   * @param {string} revision
   * @param {number} [drainMs]
   * @returns {ReturnType<typeof drainAndCleanup>}
   */
  drainAndCleanup(priorSlot, revision, drainMs) {
    return drainAndCleanup(this, priorSlot, revision, drainMs);
  }

  /**
   * @param {string} revision
   * @returns {Promise<Awaited<ReturnType<typeof convergeAfterDrain>>>}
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
   * @returns {void}
   */
  startResourceMonitor(revision) {
    return startResourceMonitor(this, revision);
  }

  /**
   * @param {boolean} [required]
   * @returns {ReturnType<typeof stopResourceMonitor>}
   */
  stopResourceMonitor(required = false) {
    return stopResourceMonitor(this, required);
  }

  /**
   * @param {string} revision
   * @returns {boolean}
   */
  acquireLock(revision) {
    return acquireLock(this, revision);
  }

  /**
   * @param {string} command
   * @param {string[]} [commandArguments]
   * @param {Record<string, string>} [extraEnvironment]
   * @returns {import("node:child_process").SpawnSyncReturns<string>}
   */
  deployment(command, commandArguments = [], extraEnvironment = {}) {
    return this.run("node", [deploymentTool, command, ...commandArguments], {
      category: "configuration",
      cwd: applicationRoot,
      env: { ...this.environment, ...extraEnvironment },
    });
  }

  /**
   * Runs a command, logs its output, and throws a ReleaseError for a failed run.
   * @param {string} command
   * @param {string[]} commandArguments
   * @param {{ cwd?: string, env?: Record<string, string | undefined>, category?: string }} [options]
   * @returns {import("node:child_process").SpawnSyncReturns<string>}
   */
  run(command, commandArguments, options = {}) {
    const spawned = spawnSync(command, commandArguments, {
      cwd: options.cwd ?? applicationRoot,
      encoding: "utf8",
      env: options.env ?? this.environment,
      maxBuffer: maxOutputMebibytes * mebibyte,
    });
    // A command that cannot start has no output streams, so each one may be null.
    /** @type {{ stdout: string | null, stderr: string | null }} */
    const streams = spawned;
    this.log(
      `${command} ${commandArguments.join(" ")}\n${streams.stdout ?? ""}\n${streams.stderr ?? ""}`,
    );
    if (spawned.error) {
      throw spawned.error;
    }
    if (spawned.status !== 0) {
      throw new ReleaseError(
        options.category ?? "preflight",
        `${command} failed`,
      );
    }
    return spawned;
  }

  /**
   * @param {string} message
   */
  log(message) {
    if (this.logPath) {
      appendFileSync(this.logPath, `${message}\n`, "utf8");
    }
  }

  assertCapacity() {
    return assertCapacity(this);
  }

  /**
   * @param {string} activeSlot
   * @returns {void}
   */
  // oxlint-disable-next-line eslint/class-methods-use-this -- executeRelease calls the check through the host seam, and test hosts override it
  assertPorts(activeSlot) {
    return assertPorts(activeSlot);
  }

  assertActiveHealth() {
    return assertActiveHealth(this);
  }

  /**
   * @param {string} [expectedRevision]
   * @returns {string}
   */
  // oxlint-disable-next-line eslint/class-methods-use-this -- executeRelease calls the check through the host seam, and test hosts override it
  assertReleaseSource(expectedRevision) {
    return assertReleaseSource(expectedRevision);
  }

  /**
   * @param {string} activeRevision
   * @returns {void}
   */
  retainArtifacts(activeRevision) {
    return retainArtifacts(this, activeRevision);
  }
}
