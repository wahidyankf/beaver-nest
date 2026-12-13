// The host-wide release lock: one directory whose owner marker names the holding process.
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { ReleaseError, errorCode } from "./release-errors.mjs";
import {
  readPrivateJson,
  staleProcessMarker,
  writePrivateJson,
} from "./release-json.mjs";

// Takes the lock, retrying once when the previous owner has exited. Returns false when a live
// process still holds it, so the caller queues instead.
/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} revision
 * @returns {boolean}
 */
export function acquireLock(host, revision) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      mkdirSync(host.lockPath, { mode: 0o700 });
      host.lockOwned = true;
      try {
        writePrivateJson(join(host.lockPath, "owner.json"), {
          schemaVersion: 1,
          pid: process.pid,
          revision,
        });
      } catch (error) {
        rmSync(host.lockPath, { recursive: true });
        host.lockOwned = false;
        throw error;
      }
      return true;
    } catch (error) {
      if (errorCode(error) !== "EEXIST" || attempt > 0) throw error;
      if (!staleProcessMarker(join(host.lockPath, "owner.json"))) return false;
      rmSync(host.lockPath, { recursive: true });
    }
  }
  return false;
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 */
export function releaseLock(host) {
  if (!host.lockOwned) return;
  const marker = readPrivateJson(join(host.lockPath, "owner.json"));
  if (marker.pid !== process.pid)
    throw new ReleaseError(
      "concurrency",
      "Refusing to release another process's lock",
    );
  try {
    host.stopResourceMonitor();
  } finally {
    rmSync(host.lockPath, { recursive: true });
    host.lockOwned = false;
  }
}
