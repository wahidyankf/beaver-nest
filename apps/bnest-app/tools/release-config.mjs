// Paths, pinned values, and environment checks the release stages share.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { normalizeProductionOrigin } from "./production-origin.mjs";
import { ReleaseError } from "./release-errors.mjs";

export const repositoryRoot = resolve(import.meta.dirname, "../../..");
export const applicationRoot = resolve(import.meta.dirname, "..");
export const deploymentTool = join(import.meta.dirname, "deployment.mjs");
export const liveViewProofTool = join(
  import.meta.dirname,
  "verify-liveview.mjs",
);
export const persistentSchedulesMigration = {
  id: "bnest-persistent-schedules-v1",
  version: 20260830000000,
  checksum: createHash("sha256")
    .update(
      readFileSync(
        join(
          applicationRoot,
          "priv/sqlite_repo/migrations/20260830000000_add_persistent_schedules.exs",
        ),
      ),
    )
    .digest("hex"),
};

// The two production slot ports, keyed by slot name.
/** @type {Record<string, number | undefined>} */
export const slots = { blue: 4000, green: 4001 };

/**
 * @param {Record<string, string | undefined>} environment
 * @param {string} name
 * @returns {string}
 */
export function requiredValue(environment, name) {
  const value = environment[name];
  if (!value) throw new ReleaseError("configuration", `${name} is required`);
  return value;
}

/**
 * @param {Record<string, string | undefined>} environment
 * @param {string} name
 * @returns {string}
 */
export function requiredPath(environment, name) {
  const value = resolve(requiredValue(environment, name));
  if (inside(repositoryRoot, value))
    throw new ReleaseError(
      "configuration",
      `${name} must be outside the repository`,
    );
  return value;
}

/**
 * @param {Record<string, string | undefined>} environment
 * @param {string} name
 * @returns {string}
 */
export function requiredOrigin(environment, name) {
  try {
    return normalizeProductionOrigin(requiredValue(environment, name)).origin;
  } catch (error) {
    throw new ReleaseError(
      "configuration",
      `${name}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * @param {string} parent
 * @param {string} child
 * @returns {boolean}
 */
export function inside(parent, child) {
  const path = relative(parent, child);
  return path === "" || (!path.startsWith("..") && !path.startsWith("/"));
}

/**
 * @param {Record<string, string | undefined>} environment
 * @returns {Record<string, string | undefined>}
 */
export function boundedReleaseEnvironment(environment) {
  /** @type {Record<string, string | undefined>} */
  const releaseEnvironment = { ...environment, ERL_FLAGS: "+S 4:4" };
  for (const name of [
    "BNEST_DEPLOY_ROOT",
    "BNEST_RUNTIME_ROOT",
    "BNEST_DEPLOY_COOKIE_FILE",
    "BNEST_DEPLOY_SECRET_KEY_BASE_FILE",
    "BNEST_DEPLOY_WORKTREE",
    "BNEST_PRODUCTION_ORIGIN",
    "RELEASE_COOKIE",
    "SECRET_KEY_BASE",
    "PHX_HOST",
    "PORT",
  ])
    delete releaseEnvironment[name];
  return releaseEnvironment;
}
