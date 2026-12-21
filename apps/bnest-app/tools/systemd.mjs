import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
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
import {
  resetFailed,
  systemctl,
  unitNames,
  unitPath,
} from "./systemd-units.mjs";

// Linux service adapter for the deployment tool. It writes the systemd
// user units for the two slots and for Caddy, and drives them through
// `systemctl --user`. The orchestrator in deployment.mjs picks this adapter
// when process.platform is "linux".

// Systemd unit values: `%` is a specifier, so it is doubled.
/**
 * @param {string} text
 * @returns {string}
 */
function systemdQuote(text) {
  return `"${text.replaceAll(/[\\"]/gu, String.raw`\$&`).replaceAll("%", "%%")}"`;
}

// EnvironmentFile values: double quotes with backslash escapes.
/**
 * @param {string} text
 * @returns {string}
 */
function environmentQuote(text) {
  return `"${text.replaceAll(/[\\"]/gu, String.raw`\$&`)}"`;
}

/**
 * @param {Readonly<import("./deployment-context.mjs").SlotServiceOptions>} options
 * @returns {string}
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
const defaultSearchPath = "/usr/local/bin:/usr/bin:/bin";

/**
 * @param {string} entry
 * @returns {boolean}
 */
function voltaOwnedPath(entry) {
  return path.posix.normalize(entry).split("/").includes(".volta");
}

/**
 * @returns {string}
 */
function servicePath() {
  if (voltaOwnedPath(process.execPath)) {
    fail("Refuse a Volta-owned node executable.");
  }
  const inherited = process.env["PATH"];
  const searchPath =
    inherited === undefined || inherited === "" ? defaultSearchPath : inherited;
  const directories = [
    path.dirname(process.execPath),
    ...searchPath.split(":"),
  ];
  return [
    ...new Set(
      directories.filter(
        (entry) => entry.startsWith("/") && !voltaOwnedPath(entry),
      ),
    ),
  ].join(":");
}

/**
 * @param {import("./caddy-config.mjs").Slot} slot
 * @param {Readonly<import("./deployment-context.mjs").SlotServiceOptions & { environmentPath?: string }>} options
 * @returns {string}
 */
export function slotUnit(slot, options) {
  const variables = {
    BNEST_CODEX_WORKING_DIRECTORY: repositoryRoot,
    BNEST_COOKIE_SECURE: "true",
    BNEST_DEPLOY_SLOT: slot,
    BNEST_DEPLOY_WEB_PUSH_PRIVATE_KEY_FILE: options.webPushPrivateKeyFile,
    BNEST_DEPLOY_WEB_PUSH_PUBLIC_KEY_FILE: options.webPushPublicKeyFile,
    BNEST_IDENTITY_CUTOVER: "true",
    BNEST_RELEASE_REVISION: options.revision,
    BNEST_REPOSITORY_ROOT: repositoryRoot,
    BNEST_RUNTIME_ROOT: options.runtimeRoot,
    BNEST_STABLE: "true",
    BNEST_WEB_PUSH_SUBJECT: options.webPushSubject,
    PATH: servicePath(),
    PHX_HOST: options.productionHost,
    PHX_SERVER: "true",
    PORT: String(slots[slot]),
    RELEASE_DISTRIBUTION: "none",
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
 * @param {import("./caddy-config.mjs").Slot} slot
 * @param {Readonly<import("./deployment-context.mjs").SlotServiceOptions>} options
 */
export function installSlotService(slot, options) {
  const unit = unitNames[slot];
  const environmentPath = path.join(paths.slots, `${slot}.env`);
  const definition = slotUnit(slot, { ...options, environmentPath });
  // Secrets live only in this mode 600 file, never in the unit.
  writeAtomic(environmentPath, secretEnvironment(options));
  writeAtomic(unitPath(unit), definition);
  systemctl("daemon-reload");
  systemctl("enable", unit);
  resetFailed(unit);
  systemctl("restart", unit);
}

// Stopping a slot that is not routed. Like the launchd adapter, a unit that is
// already gone is not an error.
/**
 * @param {import("./caddy-config.mjs").Slot} slot
 */
export function retireSlot(slot) {
  if (state().activeSlot === slot) {
    fail("Refuse to retire the active slot.");
  }
  spawnSync("systemctl", ["--user", "disable", "--now", unitNames[slot]], {
    stdio: "ignore",
  });
}

// `cp -a` keeps the release's file modes, which the copy must carry; ditto does
// the same job on macOS. Unlike ditto, cp -a does not create the parent of the
// destination, so the releases folder is created here on a fresh host.
/**
 * @param {string} source
 * @param {string} destination
 */
export function copyRelease(source, destination) {
  mkdirSync(path.dirname(destination), { mode: 0o700, recursive: true });
  run("cp", ["-a", source, destination]);
}

export {
  resetFailed,
  serviceActive,
  systemctl,
  unitNames,
  unitPath,
} from "./systemd-units.mjs";
export {
  caddyBinary,
  ensureCaddy,
  installCaddyService,
} from "./systemd-caddy.mjs";
