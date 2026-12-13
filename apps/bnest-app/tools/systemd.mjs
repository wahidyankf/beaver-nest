import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { slots } from "./caddy-config.mjs";
import {
  deploymentRoot,
  fail,
  paths,
  repositoryRoot,
  run,
  state,
  writeAtomic,
} from "./deployment-support.mjs";

// Linux service adapter for the deployment tool. It writes the systemd
// user units for the two slots and for Caddy, and drives them through
// `systemctl --user`. The orchestrator in deployment.mjs picks this adapter
// when process.platform is "linux".

// Unit names are fixed here so that drop-ins can target them.
/** @type {Record<import("./caddy-config.mjs").Slot | "caddy", string>} */
export const unitNames = {
  caddy: "bnest-caddy.service",
  blue: "bnest-app-blue.service",
  green: "bnest-app-green.service",
};

/**
 * @param {import("./caddy-config.mjs").Slot} slot
 * @param {import("./deployment-context.mjs").SlotServiceOptions} options
 */
export function installSlotService(slot, options) {
  const unit = unitNames[slot];
  const environmentPath = join(paths.slots, `${slot}.env`);
  // Secrets live only in this mode 600 file, never in the unit.
  writeAtomic(environmentPath, secretEnvironment(options));
  writeAtomic(unitPath(unit), slotUnit(slot, { ...options, environmentPath }));
  systemctl("daemon-reload");
  systemctl("enable", unit);
  resetFailed(unit);
  systemctl("restart", unit);
}

// Clears a failed state, such as one a unit file with the default start limit
// left behind. A unit systemd does not know cannot be failed, so a failure here
// is not an error.
/**
 * @param {string} unit
 */
export function resetFailed(unit) {
  spawnSync("systemctl", ["--user", "reset-failed", unit], { stdio: "ignore" });
}

// Stopping a slot that is not routed. Like the launchd adapter, a unit that is
// already gone is not an error.
/**
 * @param {import("./caddy-config.mjs").Slot} slot
 */
export function retireSlot(slot) {
  if (state().activeSlot === slot) fail("Refuse to retire the active slot.");
  spawnSync("systemctl", ["--user", "disable", "--now", unitNames[slot]], {
    stdio: "ignore",
  });
}

// cp -a keeps the release's file modes, which the copy must carry; ditto does
// the same job on macOS. Unlike ditto, cp -a does not create the parent of the
// destination, so the releases folder is created here on a fresh host.
/**
 * @param {string} source
 * @param {string} destination
 */
export function copyRelease(source, destination) {
  mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
  run("cp", ["-a", source, destination]);
}

/**
 * @param {import("./caddy-config.mjs").Slot} slot
 * @param {import("./deployment-context.mjs").SlotServiceOptions & { environmentPath?: string }} options
 */
export function slotUnit(slot, options) {
  const variables = {
    PATH: servicePath(),
    PHX_SERVER: "true",
    PORT: String(slots[slot]),
    BNEST_STABLE: "true",
    BNEST_RUNTIME_ROOT: options.runtimeRoot,
    BNEST_REPOSITORY_ROOT: repositoryRoot,
    BNEST_CODEX_WORKING_DIRECTORY: repositoryRoot,
    BNEST_COOKIE_SECURE: "true",
    BNEST_IDENTITY_CUTOVER: "true",
    BNEST_RELEASE_REVISION: options.revision,
    BNEST_DEPLOY_SLOT: slot,
    PHX_HOST: options.productionHost,
    RELEASE_DISTRIBUTION: "none",
    BNEST_DEPLOY_WEB_PUSH_PUBLIC_KEY_FILE: options.webPushPublicKeyFile,
    BNEST_DEPLOY_WEB_PUSH_PRIVATE_KEY_FILE: options.webPushPrivateKeyFile,
    BNEST_WEB_PUSH_SUBJECT: options.webPushSubject,
  };

  return [
    "[Unit]",
    `Description=Bnest app slot ${slot}`,
    "StartLimitIntervalSec=0",
    "",
    "[Service]",
    "Type=simple",
    `WorkingDirectory=${deploymentRoot}`,
    `ExecStart=${options.release}/bin/bnest_app start`,
    `EnvironmentFile=${options.environmentPath}`,
    ...Object.entries(variables).map(
      ([key, value]) => `Environment=${systemdQuote(`${key}=${value}`)}`,
    ),
    "Restart=always",
    "RestartSec=5",
    "LimitNOFILE=4096:8192",
    `StandardOutput=append:${options.logPath}`,
    `StandardError=append:${options.errorPath}`,
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

/**
 * @param {import("./deployment-context.mjs").SlotServiceOptions} options
 */
function secretEnvironment(options) {
  const cookie = readFileSync(options.cookieFile, "utf8").trim();
  const secretKeyBase = readFileSync(options.secretKeyBaseFile, "utf8").trim();
  return [
    `RELEASE_COOKIE=${environmentQuote(cookie)}`,
    `SECRET_KEY_BASE=${environmentQuote(secretKeyBase)}`,
    "",
  ].join("\n");
}

// The node that runs this tool comes first, so a unit always finds the same
// node as the release. Only absolute entries are kept: a relative entry
// would resolve against the service's working directory.
function servicePath() {
  const directories = [
    dirname(process.execPath),
    ...(process.env["PATH"] || "/usr/local/bin:/usr/bin:/bin").split(":"),
  ];
  return [
    ...new Set(directories.filter((entry) => entry.startsWith("/"))),
  ].join(":");
}

// Systemd unit values: `%` is a specifier, so it is doubled.
/**
 * @param {string} text
 */
function systemdQuote(text) {
  return `"${text.replaceAll(/[\\"]/gu, "\\$&").replaceAll("%", "%%")}"`;
}

// EnvironmentFile values: double quotes with backslash escapes.
/**
 * @param {string} text
 */
function environmentQuote(text) {
  return `"${text.replaceAll(/[\\"]/gu, "\\$&")}"`;
}

/**
 * @param {string} unit
 */
export function unitPath(unit) {
  const directory = join(homedir(), ".config", "systemd", "user");
  mkdirSync(directory, { recursive: true });
  return join(directory, unit);
}

/**
 * @param {...string} args
 */
export function systemctl(...args) {
  run("systemctl", ["--user", ...args]);
}

/**
 * @param {string} unit
 */
export function serviceActive(unit) {
  return (
    spawnSync("systemctl", ["--user", "is-active", "--quiet", unit], {
      stdio: "ignore",
    }).status === 0
  );
}

export {
  caddyBinary,
  ensureCaddy,
  installCaddyService,
} from "./systemd-caddy.mjs";
