import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import nodePath from "node:path";

import { slots } from "./caddy-config.mjs";

/** @typedef {import("./deployment-context.mjs").DeploymentState} DeploymentState */

/**
 * @param {string} message
 * @returns {never}
 */
export function fail(message) {
  process.stderr.write(`bnest deployment: ${message}\n`);
  process.exitCode = 1;
  throw new Error(message);
}

/**
 * @param {string} name
 * @returns {string}
 */
export function requiredEnvironment(name) {
  const value = process.env[name];
  if (!value) {
    fail(`${name} must point to machine-local deployment state.`);
  }
  return nodePath.resolve(value);
}

// Shared by the orchestrator and both service adapters. Reads its roots from
// the environment when it loads, so every importer runs under BNEST_DEPLOY_ROOT.
export const repositoryRoot = nodePath.resolve(import.meta.dirname, "../../..");
export const deploymentRoot = requiredEnvironment("BNEST_DEPLOY_ROOT");
export const paths = {
  config: nodePath.join(deploymentRoot, "caddy", "Caddyfile"),
  // Used on macOS only; read by the launchd adapter.
  launchAgents: nodePath.join(homedir(), "Library", "LaunchAgents"),
  logs: nodePath.join(deploymentRoot, "logs"),
  releases: nodePath.join(deploymentRoot, "releases"),
  slots: nodePath.join(deploymentRoot, "slots"),
  state: nodePath.join(deploymentRoot, "state.json"),
};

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
 * @param {string} program
 * @param {readonly string[]} args
 * @param {import("./deployment-context.mjs").RunOptions} [options]
 */
export function run(program, args, options = {}) {
  const result = spawnSync(program, args, {
    encoding: "utf8",
    stdio: "inherit",
    ...options,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    fail(`${program} exited with ${result.status}.`);
  }
}

/**
 * @param {string} program
 * @param {readonly string[]} args
 * @param {Omit<import("node:child_process").ExecFileSyncOptions, "encoding">} [options]
 * @returns {string}
 */
export function output(program, args, options = {}) {
  return execFileSync(program, args, { encoding: "utf8", ...options }).trim();
}

/**
 * @param {string} path
 * @param {string} contents
 */
export function writeAtomic(path, contents) {
  mkdirSync(nodePath.dirname(path), { recursive: true });
  const temporary = nodePath.join(
    nodePath.dirname(path),
    `.${Date.now()}-${process.pid}.tmp`,
  );
  writeFileSync(temporary, contents, { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, path);
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isRecord(value) {
  return typeof value === "object" && value !== null;
}

/**
 * @param {unknown} value
 * @returns {value is import("./caddy-config.mjs").Slot}
 */
function isSlot(value) {
  return typeof value === "string" && Object.hasOwn(slots, value);
}

/**
 * A state field the file may omit: absent takes the default, and a present
 * value must pass its check.
 * @template T The type of the field.
 * @param {Record<string, unknown>} record
 * @param {string} key
 * @param {(value: unknown) => value is T} check
 * @param {T} fallback
 * @returns {T}
 */
function optionalField(record, key, check, fallback) {
  const value = record[key];
  if (value === undefined) {
    return fallback;
  }
  if (!check(value)) {
    throw new Error(`invalid ${key}`);
  }
  return value;
}

/**
 * @param {unknown} value
 * @returns {value is string | null}
 */
function isTextOrNull(value) {
  return value === null || typeof value === "string";
}

/**
 * @param {unknown} value
 * @returns {value is import("./caddy-config.mjs").Slot | null}
 */
function isSlotOrNull(value) {
  return value === null || isSlot(value);
}

/**
 * @param {unknown} value
 * @returns {value is boolean}
 */
function isBoolean(value) {
  return typeof value === "boolean";
}

/**
 * @returns {DeploymentState}
 */
export function state() {
  if (!existsSync(paths.state)) {
    return {
      activeRevision: null,
      activeSlot: "blue",
      healthChecked: false,
      previousRevision: null,
      previousSlot: null,
    };
  }

  try {
    /** @type {unknown} */
    const parsed = JSON.parse(readFileSync(paths.state, "utf8"));
    if (!isRecord(parsed) || !isSlot(parsed["activeSlot"])) {
      throw new Error("invalid active slot");
    }
    return {
      activeRevision: optionalField(
        parsed,
        "activeRevision",
        isTextOrNull,
        null,
      ),
      activeSlot: parsed["activeSlot"],
      healthChecked: optionalField(parsed, "healthChecked", isBoolean, false),
      previousRevision: optionalField(
        parsed,
        "previousRevision",
        isTextOrNull,
        null,
      ),
      previousSlot: optionalField(parsed, "previousSlot", isSlotOrNull, null),
    };
  } catch {
    fail("Deployment state is unreadable; refuse to route traffic blindly.");
  }
}

// Volta keeps its shims and tool images under a `.volta` directory, and its versions change under
// the user, so a service never carries them.
/**
 * @param {string} entry
 * @returns {boolean}
 */
function voltaOwnedPath(entry) {
  return nodePath.posix.normalize(entry).split("/").includes(".volta");
}

// The PATH a slot service runs under. The directory of the node that runs this tool comes first, so a
// unit or plist finds the same node as the release. Only absolute entries are kept: a relative entry
// would resolve against the service's working directory.
/**
 * @param {string} execPath
 * @param {string} searchPath
 * @returns {string}
 */
export function servicePathFor(execPath, searchPath) {
  if (voltaOwnedPath(execPath)) {
    fail("Refuse a Volta-owned node executable.");
  }
  const directories = [nodePath.dirname(execPath), ...searchPath.split(":")];
  return [
    ...new Set(
      directories.filter(
        (entry) => entry.startsWith("/") && !voltaOwnedPath(entry),
      ),
    ),
  ].join(":");
}
