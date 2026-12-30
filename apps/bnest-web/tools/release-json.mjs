// Private JSON files and the last JSON line of a deployment command's output.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import nodePath from "node:path";

import { ReleaseError, errorCode } from "./release-errors.mjs";

/**
 * @typedef {object} ProxyStatus
 * @property {string} activeSlot
 * @property {string | null} [activeRevision]
 * @property {string | null} [previousRevision]
 * @property {boolean} caddyReady
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isRecord(value) {
  return typeof value === "object" && value !== null;
}

/**
 * @param {unknown} value
 * @returns {value is string | null | undefined}
 */
function isOptionalText(value) {
  return value === undefined || value === null || typeof value === "string";
}

/**
 * @param {unknown} value
 * @returns {value is ProxyStatus}
 */
function isProxyStatus(value) {
  return (
    isRecord(value) &&
    typeof value["activeSlot"] === "string" &&
    typeof value["caddyReady"] === "boolean" &&
    isOptionalText(value["activeRevision"]) &&
    isOptionalText(value["previousRevision"])
  );
}

/**
 * @param {unknown} value
 * @param {string} label
 * @returns {ProxyStatus}
 */
function proxyStatusOf(value, label) {
  if (!isProxyStatus(value)) {
    throw new ReleaseError("preflight", `${label} was not a proxy status`);
  }
  return value;
}

// The deployment tool prints pretty JSON, so the last line that parses alone wins; the whole
// payload is the fallback.
/**
 * @param {string} text
 * @param {string} label
 * @returns {ProxyStatus}
 */
export function parseLastJson(text, label) {
  for (const line of text.trim().split(/\r?\n/u).toReversed()) {
    /** @type {unknown} */
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      // Deployment status is pretty-printed, so fall through to the full payload.
      continue;
    }
    return proxyStatusOf(parsed, label);
  }
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ReleaseError("preflight", `${label} was not valid JSON`);
  }
  return proxyStatusOf(parsed, label);
}

// Private JSON files are pretty-printed with this indent.
const jsonIndent = 2;

/**
 * @param {string} path
 * @param {unknown} value
 */
export function writePrivateJson(path, value) {
  mkdirSync(nodePath.dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, jsonIndent)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}

/**
 * @param {string} path
 * @returns {unknown}
 */
export function readPrivateJson(path) {
  try {
    /** @type {unknown} */
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed;
  } catch {
    throw new ReleaseError(
      "artifact",
      `Manifest ${nodePath.basename(path)} is unreadable`,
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
    const pid = isRecord(marker) ? marker["pid"] : undefined;
    if (
      !isRecord(marker) ||
      marker["schemaVersion"] !== 1 ||
      typeof pid !== "number" ||
      !Number.isInteger(pid)
    ) {
      return false;
    }
    try {
      process.kill(pid, 0);
      return false;
    } catch (error) {
      return errorCode(error) === "ESRCH";
    }
  } catch {
    return false;
  }
}
