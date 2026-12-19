// The cutover stages: prove the routed revision, drain the prior slot and clean up, then converge
// the schedules after the drain.
import { ReleaseError } from "./release-errors.mjs";
import { liveViewProofTool } from "./release-config.mjs";
import { parseLastJson } from "./release-json.mjs";

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} revision
 */
export function proveRouted(host, revision) {
  const proxyStatus = parseLastJson(
    host.deployment("proxy:status").stdout,
    "proxy status",
  );
  if (!proxyStatus.caddyReady || proxyStatus.activeRevision !== revision) {
    throw new ReleaseError("routed-proof", "Routed revision proof failed");
  }
  host.run("node", [liveViewProofTool], {
    category: "routed-proof",
    env: {
      ...host.environment,
      BNEST_PRODUCTION_ORIGIN: host.productionOrigin,
    },
  });
  host.log(`routed LiveView passed ${revision}`);
}

// The default drain window: five minutes.
const defaultDrainMs = 300_000;

// Waits out the drain window, then requires the resource evidence to show no health failures
// before the prior slot is retired and the artifacts are pruned.
/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} priorSlot
 * @param {string} revision
 * @param {number} [drainMs]
 */
export async function drainAndCleanup(
  host,
  priorSlot,
  revision,
  drainMs = defaultDrainMs,
) {
  if (!Number.isInteger(drainMs) || drainMs < 0) {
    throw new ReleaseError(
      "cleanup",
      "Drain duration must be a nonnegative integer",
    );
  }
  await new Promise((resolve) => {
    setTimeout(resolve, drainMs);
  });
  // The required stop never returns null while a monitor runs; a missing monitor
  // is a fault here, so the summary is read as present.
  const resourceSummary = host.stopResourceMonitor(true);
  if (resourceSummary === null) {
    throw new TypeError("The resource monitor stopped without a summary");
  }
  if (resourceSummary.healthFailures > 0) {
    throw new ReleaseError(
      "continuity",
      "Caddy health failed during the release window",
    );
  }
  host.deployment("deploy:retire", ["--slot", priorSlot]);
  host.retainArtifacts(revision);
  host.log(`cleanup passed ${revision}`);
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} revision
 */
export function convergeAfterDrain(host, revision) {
  host.deployment("release:converge", ["--revision", revision]);
  host.log(`convergence passed ${revision}`);
}
