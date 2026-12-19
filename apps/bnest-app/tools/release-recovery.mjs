// The recovery stage: decides how a failed release stops, rolls back, or cleans up from how far
// it got, and returns the one result the run ends with.
import { recorded, stopped } from "./release-result.mjs";

/** @typedef {import("./release-result.mjs").ReleaseRunState} ReleaseRunState */
/** @typedef {import("./release-errors.mjs").ReleaseError} ReleaseError */
/** @typedef {import("./release-result.mjs").ReleaseResult} ReleaseResult */

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {ReleaseRunState} state
 * @param {ReleaseError} releaseError
 * @returns {Promise<ReleaseResult>}
 */
async function recoverActivationFailure(host, state, releaseError) {
  try {
    const recovery = await host.recoverActivation(
      recorded(state.priorSlot, "prior slot"),
      recorded(state.candidateSlot, "candidate slot"),
    );
    await host.discardArtifact(
      recorded(state.releaseRevision, "release revision"),
    );
    state.evidenceIds.push(recovery, "artifact-cleanup");
    return stopped(state, {
      errorCategory: releaseError.category,
      nextTransition: "diagnose",
      outcome: recovery === "rollback" ? "rolled-back" : "failed",
    });
  } catch {
    return stopped(state, {
      errorCategory: "rollback",
      nextTransition: "recover-route",
      outcome: "failed",
    });
  }
}

// A candidate that was prepared but never promoted is retired. A failure here stops the run.
/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {ReleaseRunState} state
 * @returns {Promise<ReleaseResult | null>}
 */
async function discardProposedCandidate(host, state) {
  try {
    await host.discardCandidate(
      recorded(state.candidateSlot, "candidate slot"),
    );
    state.evidenceIds.push("candidate-cleanup");
    return null;
  } catch {
    return stopped(state, {
      errorCategory: "cleanup",
      nextTransition: "cleanup",
      outcome: "failed",
    });
  }
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {ReleaseRunState} state
 * @param {ReleaseError} releaseError
 * @returns {Promise<ReleaseResult>}
 */
async function rollBackUnrouted(host, state, releaseError) {
  try {
    await host.rollback();
    await host.discardCandidate(
      recorded(state.candidateSlot, "candidate slot"),
    );
    await host.discardArtifact(
      recorded(state.releaseRevision, "release revision"),
    );
    state.evidenceIds.push("rollback");
    return stopped(state, {
      errorCategory: releaseError.category,
      nextTransition: "diagnose",
      outcome: "rolled-back",
    });
  } catch {
    return stopped(state, {
      errorCategory: "rollback",
      nextTransition: "recover-route",
      outcome: "failed",
    });
  }
}

// A capacity or continuity failure after routing rolls the route back; any other failure after
// routing stops for cleanup without touching the route.
/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {ReleaseRunState} state
 * @param {ReleaseError} releaseError
 * @returns {Promise<ReleaseResult>}
 */
async function recoverRouted(host, state, releaseError) {
  if (["capacity", "continuity"].includes(releaseError.category)) {
    try {
      await host.rollback();
      await host.discardCandidate(
        recorded(state.candidateSlot, "candidate slot"),
      );
      await host.discardArtifact(
        recorded(state.releaseRevision, "release revision"),
      );
      state.evidenceIds.push("rollback");
      return stopped(state, {
        errorCategory: releaseError.category,
        nextTransition: "preflight",
        outcome: "rolled-back",
      });
    } catch {
      return stopped(state, {
        errorCategory: "rollback",
        nextTransition: "recover-route",
        outcome: "failed",
      });
    }
  }

  return stopped(state, {
    errorCategory: releaseError.category,
    nextTransition: "cleanup",
    outcome: "failed",
  });
}

// Removes the artifact of a release that stopped before it was routed. A failure here stops the
// run for cleanup.
/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {ReleaseRunState} state
 * @returns {Promise<ReleaseResult | null>}
 */
async function discardBuildArtifacts(host, state) {
  if (
    state.releaseRevision &&
    ["build", "migration-proof", "candidate-proof"].includes(state.fromState)
  ) {
    try {
      await host.discardArtifact(state.releaseRevision);
      state.evidenceIds.push("artifact-cleanup");
    } catch {
      return stopped(state, {
        errorCategory: "cleanup",
        nextTransition: "cleanup",
        outcome: "failed",
      });
    }
  }
  return null;
}

/**
 * @param {ReleaseRunState} state
 * @param {ReleaseError} releaseError
 * @returns {ReleaseResult}
 */
function stopWithOutcome(state, releaseError) {
  return stopped(state, {
    errorCategory: releaseError.category,
    nextTransition: ["deferred", "queued"].includes(releaseError.outcome)
      ? "preflight"
      : "diagnose",
    outcome: releaseError.outcome,
  });
}

// Decides the failure outcome from how far the release got. The branches run in order, and each
// one either returns a result or falls through to the next.
/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {ReleaseRunState} state
 * @param {ReleaseError} releaseError
 * @returns {Promise<ReleaseResult>}
 */
export async function recoverFailure(host, state, releaseError) {
  if (state.activationAttempted && !state.activated) {
    return recoverActivationFailure(host, state, releaseError);
  }
  if (
    !state.activated &&
    state.candidateSlot &&
    state.fromState === "candidate-proof"
  ) {
    const discarded = await discardProposedCandidate(host, state);
    if (discarded) {
      return discarded;
    }
  }
  if (state.activated && !state.routed) {
    return rollBackUnrouted(host, state, releaseError);
  }
  if (state.routed) {
    return recoverRouted(host, state, releaseError);
  }
  const cleaned = await discardBuildArtifacts(host, state);
  if (cleaned) {
    return cleaned;
  }
  return stopWithOutcome(state, releaseError);
}
