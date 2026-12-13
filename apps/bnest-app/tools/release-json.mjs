// Private JSON files and the last JSON line of a deployment command's output.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";

import { ReleaseError, errorCode } from "./release-errors.mjs";

/**
 * @typedef {object} ProxyStatus
 * @property {string} activeSlot
 * @property {string | null} activeRevision
 * @property {string | null} [previousRevision]
 * @property {boolean} caddyReady
 */

// The deployment tool prints pretty JSON, so the last line that parses alone wins; the whole
// payload is the fallback.
/**
 * @param {string} text
 * @param {string} label
 * @returns {ProxyStatus}
 */
export function parseLastJson(text, label) {
  for (const line of text.trim().split(/\r?\n/u).toReversed()) {
    try {
      return JSON.parse(line);
    } catch {
      // Deployment status is pretty-printed, so fall through to the full payload.
    }
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ReleaseError("preflight", `${label} was not valid JSON`);
  }
}

/**
 * @param {string} path
 * @param {unknown} value
 */
export function writePrivateJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}

/**
 * @param {string} path
 * @template T
 * @returns {T}
 */
export function readPrivateJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new ReleaseError(
      "artifact",
      `Manifest ${basename(path)} is unreadable`,
    );
  }
}

// A lock whose owner has exited can be taken over; a live owner or an unreadable marker cannot.
/**
 * @param {string} path
 * @returns {boolean}
 */
export function staleProcessMarker(path) {
  try {
    const marker = readPrivateJson(path);
    if (marker.schemaVersion !== 1 || !Number.isInteger(marker.pid))
      return false;
    try {
      process.kill(marker.pid, 0);
      return false;
    } catch (error) {
      return errorCode(error) === "ESRCH";
    }
  } catch {
    return false;
  }
}
