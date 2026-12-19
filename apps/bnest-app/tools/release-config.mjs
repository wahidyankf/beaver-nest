// Paths, pinned values, and environment checks the release stages share.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import nodePath from "node:path";

import { normalizeProductionOrigin } from "./production-origin.mjs";
import { ReleaseError } from "./release-errors.mjs";

export const repositoryRoot = nodePath.resolve(import.meta.dirname, "../../..");
export const applicationRoot = nodePath.resolve(import.meta.dirname, "..");
export const deploymentTool = nodePath.join(
  import.meta.dirname,
  "deployment.mjs",
);
export const liveViewProofTool = nodePath.join(
  import.meta.dirname,
  "verify-liveview.mjs",
);
export const persistentSchedulesMigration = {
  checksum: createHash("sha256")
    .update(
      readFileSync(
        nodePath.join(
          applicationRoot,
          "priv/sqlite_repo/migrations/20260830000000_add_persistent_schedules.exs",
        ),
      ),
    )
    .digest("hex"),
  id: "bnest-persistent-schedules-v1",
  version: 20_260_830_000_000,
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
  if (!value) {
    throw new ReleaseError("configuration", `${name} is required`);
  }
  return value;
}

/**
 * @param {string} parent
 * @param {string} child
 * @returns {boolean}
 */
export function inside(parent, child) {
  const path = nodePath.relative(parent, child);
  return path === "" || (!path.startsWith("..") && !path.startsWith("/"));
}

/**
 * @param {Record<string, string | undefined>} environment
 * @param {string} name
 * @returns {string}
 */
export function requiredPath(environment, name) {
  const value = nodePath.resolve(requiredValue(environment, name));
  if (inside(repositoryRoot, value)) {
    throw new ReleaseError(
      "configuration",
      `${name} must be outside the repository`,
    );
  }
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
 * @param {Record<string, string | undefined>} environment
 * @returns {Record<string, string | undefined>}
 */
export function boundedReleaseEnvironment(environment) {
  const withheld = new Set([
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
  ]);
  return Object.fromEntries(
    Object.entries({ ...environment, ERL_FLAGS: "+S 4:4" }).filter(
      ([name]) => !withheld.has(name),
    ),
  );
}
