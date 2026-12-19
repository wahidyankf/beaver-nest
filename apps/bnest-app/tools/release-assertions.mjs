// The checks a release runs before it trusts the machine: the source tree, capacity, ports, and
// the active route. Each one throws a ReleaseError and changes nothing.
import { execFileSync, spawnSync } from "node:child_process";

import { repositoryRoot, slots } from "./release-config.mjs";
import { ReleaseError } from "./release-errors.mjs";
import { parseLastJson } from "./release-json.mjs";

/**
 * @param {string} command
 * @param {string[]} commandArguments
 * @param {string} cwd
 * @returns {string}
 */
export function output(command, commandArguments, cwd) {
  return execFileSync(command, commandArguments, {
    cwd,
    encoding: "utf8",
  }).trim();
}

// The exit status hippo gives when the machine lacks capacity for now (EX_TEMPFAIL).
const capacityExitStatus = 75;

/**
 * @param {import("./release-host.mjs").MachineHost} host
 */
export function assertCapacity(host) {
  const capacity = spawnSync(
    host.hippoBinary,
    ["release", "check", "--disk-path", host.deploymentRoot],
    { encoding: "utf8" },
  );
  if (capacity.status !== 0) {
    throw new ReleaseError(
      capacity.status === capacityExitStatus ? "capacity" : "configuration",
      capacity.stderr.trim() || "Resource capacity check failed",
      "deferred",
    );
  }
}

/**
 * @param {number | undefined} port
 * @returns {string[]}
 */
function listenerPids(port) {
  const spawned = spawnSync(
    "lsof",
    ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"],
    { encoding: "utf8" },
  );
  if (spawned.status !== 0) {
    return [];
  }
  return spawned.stdout.trim().split(/\s+/u).filter(Boolean);
}

// The stable Caddy port and the port the release E2E suite binds.
const caddyPort = 4100;
const releaseE2ePort = 4010;

/**
 * @param {string} activeSlot
 */
export function assertPorts(activeSlot) {
  const inactiveSlot = activeSlot === "blue" ? "green" : "blue";
  if (listenerPids(slots[activeSlot]).length === 0) {
    throw new ReleaseError(
      "port",
      "The active production port has no listener",
    );
  }
  if (listenerPids(slots[inactiveSlot]).length > 0) {
    throw new ReleaseError("port", "The inactive production port is occupied");
  }
  if (listenerPids(caddyPort).length === 0) {
    throw new ReleaseError("port", "The stable Caddy port has no listener");
  }
  if (listenerPids(releaseE2ePort).length > 0) {
    throw new ReleaseError("port", "The release E2E port is occupied");
  }
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 */
export function assertActiveHealth(host) {
  const status = parseLastJson(
    host.deployment("proxy:status").stdout,
    "proxy status",
  );
  if (!status.caddyReady) {
    throw new ReleaseError(
      "preflight",
      "Active route degraded during release gates",
    );
  }
}

/**
 * @param {string} [expectedRevision]
 * @returns {string}
 */
export function assertReleaseSource(expectedRevision) {
  const branch = output("git", ["branch", "--show-current"], repositoryRoot);
  const revision = output("git", ["rev-parse", "HEAD"], repositoryRoot);
  const remoteRevision = output(
    "git",
    ["rev-parse", "origin/main"],
    repositoryRoot,
  );
  const status = output("git", ["status", "--porcelain"], repositoryRoot);
  if (
    branch !== "main" ||
    status ||
    revision !== remoteRevision ||
    (expectedRevision && revision !== expectedRevision)
  ) {
    throw new ReleaseError(
      "preflight",
      "Release source must remain clean origin/main",
    );
  }
  return revision;
}
