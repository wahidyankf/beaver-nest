// The release orchestration: runs the stages in order over a host, and on failure hands the run
// to the recovery stage. Every path ends in one result object.
import { ReleaseError } from "./release-errors.mjs";
import { gateManifest } from "./release-gates.mjs";
import { recoverFailure } from "./release-recovery.mjs";
import { complete, recorded } from "./release-result.mjs";

/** @typedef {import("./release-result.mjs").ReleaseRunState} ReleaseRunState */
/** @typedef {import("./release-result.mjs").ReleaseResult} ReleaseResult */

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {ReleaseRunState} state
 * @returns {Promise<ReleaseResult>}
 */
async function proveCoalesced(host, state) {
  state.fromState = "routed-proof";
  await host.proveRouted(recorded(state.releaseRevision, "release revision"));
  state.evidenceIds.push("coalesced-active", "routed-liveview");
  return complete(state);
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {ReleaseRunState} state
 */
async function runGatesAndBuild(host, state) {
  state.fromState = "pre-artifact-gates";
  await host.runGates(
    recorded(state.releaseRevision, "release revision"),
    gateManifest,
  );
  state.evidenceIds.push(...gateManifest.map(({ id }) => id));

  state.fromState = "build";
  await host.build(
    recorded(state.releaseRevision, "release revision"),
    state.evidenceIds,
  );
  // `build` audits the artifact right after release:build and throws before
  // it writes the manifest, so reaching this line means the audit passed.
  state.evidenceIds.push("artifact-audit", "artifact-manifest");
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {ReleaseRunState} state
 */
async function proveMigrationAndCandidate(host, state) {
  state.fromState = "migration-proof";
  state.migrationState = await host.proveMigration(
    recorded(state.releaseRevision, "release revision"),
  );
  state.evidenceIds.push("migration-proof");

  state.candidateSlot = state.priorSlot === "blue" ? "green" : "blue";
  state.fromState = "candidate-proof";
  await host.prepareCandidate(
    state.candidateSlot,
    recorded(state.releaseRevision, "release revision"),
  );
  state.evidenceIds.push("candidate-proof");
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {{ drainMs?: number }} options
 * @param {ReleaseRunState} state
 */
async function promoteAndCutOver(host, options, state) {
  state.fromState = "promote";
  state.activationAttempted = true;
  await host.activate(recorded(state.candidateSlot, "candidate slot"));
  state.activated = true;
  state.evidenceIds.push("promotion");

  state.fromState = "routed-proof";
  await host.proveRouted(recorded(state.releaseRevision, "release revision"));
  state.routed = true;
  state.evidenceIds.push("routed-liveview");

  state.fromState = "cleanup";
  await host.drainAndCleanup(
    recorded(state.priorSlot, "prior slot"),
    recorded(state.releaseRevision, "release revision"),
    options.drainMs,
  );
  state.evidenceIds.push("cleanup");

  state.fromState = "convergence";
  await host.convergeAfterDrain(
    recorded(state.releaseRevision, "release revision"),
  );
  state.evidenceIds.push("convergence");
}

// The happy path: preflight, then either the coalesced proof of an active revision or the full
// sequence of gates, build, candidate, promotion, cutover, cleanup, and convergence.
/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {{ revision?: string | undefined, drainMs?: number }} options
 * @param {ReleaseRunState} state
 * @returns {Promise<ReleaseResult>}
 */
async function runStages(host, options, state) {
  const preflight = await host.preflight(options.revision);
  state.releaseRevision = preflight.revision;
  state.priorSlot = preflight.activeSlot;
  state.evidenceIds.push("preflight");

  if (preflight.alreadyActive) {
    return proveCoalesced(host, state);
  }

  await runGatesAndBuild(host, state);
  await proveMigrationAndCandidate(host, state);
  await promoteAndCutOver(host, options, state);
  return complete(state);
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {{ revision?: string | undefined, drainMs?: number }} [options]
 * @returns {Promise<ReleaseResult>}
 */
export async function executeRelease(host, options = {}) {
  /** @type {ReleaseRunState} */
  const state = {
    activated: false,
    activationAttempted: false,
    candidateSlot: null,
    evidenceIds: [],
    fromState: "preflight",
    migrationState: "not-required",
    priorSlot: null,
    releaseRevision: null,
    routed: false,
    startedAt: Date.now(),
  };

  try {
    return await runStages(host, options, state);
  } catch (error) {
    const releaseError =
      error instanceof ReleaseError
        ? error
        : new ReleaseError("preflight", "Unexpected release failure");
    return await recoverFailure(host, state, releaseError);
  } finally {
    await host.releaseLock();
  }
}
