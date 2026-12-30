// The systemd user units the Linux adapter manages, and the systemctl calls
// both the slot and the Caddy units share.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import { run } from "./deployment-support.mjs";

// Unit names are fixed here so that drop-ins can target them.
/** @type {Record<import("./caddy-config.mjs").Slot | "caddy", string>} */
export const unitNames = {
  blue: "bnest-app-blue.service",
  caddy: "bnest-caddy.service",
  green: "bnest-app-green.service",
};

// Clears a failed state, such as one a unit file with the default start limit
// left behind. A unit systemd does not know cannot be failed, so a failure here
// is not an error.
/**
 * @param {string} unit
 */
export function resetFailed(unit) {
  spawnSync("systemctl", ["--user", "reset-failed", unit], { stdio: "ignore" });
}

/**
 * @param {string} unit
 * @returns {string}
 */
export function unitPath(unit) {
  const directory = path.join(homedir(), ".config", "systemd", "user");
  mkdirSync(directory, { recursive: true });
  return path.join(directory, unit);
}

/**
 * @param {...string} args
 */
export function systemctl(...args) {
  run("systemctl", ["--user", ...args]);
}

/**
 * @param {string} unit
 * @returns {boolean}
 */
export function serviceActive(unit) {
  return (
    spawnSync("systemctl", ["--user", "is-active", "--quiet", unit], {
      stdio: "ignore",
    }).status === 0
  );
}
