// The host-wide release lock: one directory whose owner marker names the holding process.
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";

import { ReleaseError, errorCode } from "./release-errors.mjs";
import {
  isRecord,
  readPrivateJson,
  staleProcessMarker,
  writePrivateJson,
} from "./release-json.mjs";

// The first attempt, and one retry after a stale owner is cleared.
const lockAttempts = 2;

// Takes the lock, retrying once when the previous owner has exited. Returns false when a live
// process still holds it, so the caller queues instead.
/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} revision
 * @returns {boolean}
 */
export function acquireLock(host, revision) {
  for (let attempt = 0; attempt < lockAttempts; attempt += 1) {
    try {
      mkdirSync(host.lockPath, { mode: 0o700 });
      host.lockOwned = true;
      try {
        writePrivateJson(path.join(host.lockPath, "owner.json"), {
          pid: process.pid,
          revision,
          schemaVersion: 1,
        });
      } catch (error) {
        rmSync(host.lockPath, { recursive: true });
        host.lockOwned = false;
        throw error;
      }
      return true;
    } catch (error) {
      if (errorCode(error) !== "EEXIST" || attempt > 0) {
        throw error;
      }
      if (!staleProcessMarker(path.join(host.lockPath, "owner.json"))) {
        return false;
      }
      rmSync(host.lockPath, { recursive: true });
    }
  }
  return false;
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 */
export function releaseLock(host) {
  if (!host.lockOwned) {
    return;
  }
  const marker = readPrivateJson(path.join(host.lockPath, "owner.json"));
  if (!isRecord(marker) || marker["pid"] !== process.pid) {
    throw new ReleaseError(
      "concurrency",
      "Refusing to release another process's lock",
    );
  }
  try {
    host.stopResourceMonitor();
  } finally {
    rmSync(host.lockPath, { recursive: true });
    host.lockOwned = false;
  }
}
