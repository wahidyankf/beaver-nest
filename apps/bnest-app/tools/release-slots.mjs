// The candidate and slot commands: prepare a candidate, activate it, retire a slot or an artifact,
// recover a failed activation, and roll back.
import { rmSync } from "node:fs";
import path from "node:path";

import { slots } from "./release-config.mjs";
import { ReleaseError } from "./release-errors.mjs";
import { parseLastJson } from "./release-json.mjs";

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} slot
 * @param {string} revision
 */
export function prepareCandidate(host, slot, revision) {
  host.assertCapacity();
  host.deployment("deploy:prepare", ["--slot", slot, "--revision", revision]);
  host.verifyCandidateRevision(slot, revision);
  host.log(`candidate passed ${slot} ${revision}`);
}

// Proves the candidate slot answers with the release revision in its readiness headers.
/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} slot
 * @param {string} revision
 */
export function verifyCandidateRevision(host, slot, revision) {
  const response = host.run(
    "curl",
    [
      "-fsS",
      "--max-time",
      "5",
      "-D",
      "-",
      "-o",
      "/dev/null",
      `http://127.0.0.1:${slots[slot]}/health/ready`,
    ],
    { category: "candidate" },
  );
  if (
    !response.stdout.toLowerCase().includes(`x-bnest-revision: ${revision}`)
  ) {
    throw new ReleaseError("candidate", "Candidate revision proof failed");
  }
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} slot
 */
export function activate(host, slot) {
  host.deployment("deploy:promote", ["--slot", slot]);
  host.log(`promoted ${slot}`);
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} slot
 */
export function discardCandidate(host, slot) {
  host.deployment("deploy:retire", ["--slot", slot]);
  host.log(`candidate retired ${slot}`);
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} revision
 */
export function discardArtifact(host, revision) {
  for (const root of ["build", "manifests", "releases"]) {
    rmSync(
      path.join(
        host.deploymentRoot,
        root,
        root === "manifests" ? `${revision}.json` : revision,
      ),
      {
        force: true,
        recursive: true,
      },
    );
  }
  host.log(`artifact retired ${revision}`);
}

// After a failed promotion, the proxy decides the outcome: a candidate route is rolled back, a
// prior route keeps its slot and only the candidate is discarded, and any other route is refused.
/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} priorSlot
 * @param {string} candidateSlot
 * @returns {Promise<string>}
 */
export async function recoverActivation(host, priorSlot, candidateSlot) {
  const state = parseLastJson(
    host.deployment("proxy:status").stdout,
    "proxy status",
  );
  if (state.activeSlot === candidateSlot) {
    await host.rollback();
    await host.discardCandidate(candidateSlot);
    return "rollback";
  }
  if (state.activeSlot === priorSlot) {
    await host.discardCandidate(candidateSlot);
    return "candidate-cleanup";
  }
  throw new ReleaseError(
    "rollback",
    "Active route is unknown after promotion failure",
  );
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 */
export function rollback(host) {
  host.deployment("deploy:rollback");
  host.log("warm rollback passed");
}
