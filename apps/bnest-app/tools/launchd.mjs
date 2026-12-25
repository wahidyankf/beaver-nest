import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import nodePath from "node:path";

import { slots } from "./caddy-config.mjs";
import {
  output,
  paths,
  repositoryRoot,
  run,
  state,
  writeAtomic,
  fail,
} from "./deployment-support.mjs";

// The macOS service adapter: the Caddy and slot LaunchAgents, driven by
// launchctl. The functions below were moved from deployment.mjs unchanged.
const label = "com.bnest.caddy";

export function caddyBinary() {
  try {
    return `${output("brew", ["--prefix", "caddy"])}/bin/caddy`;
  } catch {
    return "/opt/homebrew/bin/caddy";
  }
}

export function ensureCaddy() {
  if (!existsSync(caddyBinary())) {
    run("brew", ["install", "caddy"]);
  }
}

function caddyLaunchAgent() {
  const binary = caddyBinary();
  const plistPath = nodePath.join(paths.launchAgents, `${label}.plist`);

  return {
    contents: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array>
    <string>${binary}</string><string>run</string><string>--config</string><string>${paths.config}</string><string>--adapter</string><string>caddyfile</string>
  </array>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${nodePath.join(paths.logs, "caddy.log")}</string>
  <key>StandardErrorPath</key><string>${nodePath.join(paths.logs, "caddy.error.log")}</string>
</dict></plist>
`,
    path: plistPath,
  };
}

// The user id that names the launchd domain; read through a typed alias.
function currentUid() {
  return process.getuid?.();
}

/**
 * @param {import("./caddy-config.mjs").Slot} slot
 * @returns {string}
 */
function slotLabel(slot) {
  return `com.bnest.app.${slot}`;
}

/**
 * @param {string} value
 * @returns {string}
 */
function escapeXml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

// The search path a slot gets when the deployment tool runs without one.
const defaultSearchPath = "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";

/**
 * Volta keeps its shims and tool images under a `.volta` directory, and its
 * versions change under the user, so a slot never carries them. systemd.mjs
 * filters the same entries.
 * @param {string} entry
 * @returns {boolean}
 */
function voltaOwnedPath(entry) {
  return nodePath.posix.normalize(entry).split("/").includes(".volta");
}

/**
 * @param {string | undefined} inherited
 * @returns {string}
 */
function slotSearchPath(inherited) {
  const searchPath =
    inherited === undefined || inherited === "" ? defaultSearchPath : inherited;
  return searchPath
    .split(":")
    .filter((entry) => !voltaOwnedPath(entry))
    .join(":");
}

/**
 * @param {import("./caddy-config.mjs").Slot} slot
 * @param {string} runtimeRoot
 * @param {string} cookieFile
 * @param {string} secretKeyBaseFile
 * @param {string} webPushPublicKeyFile
 * @param {string} webPushPrivateKeyFile
 * @param {string} webPushSubject
 * @param {string} productionHost
 * @param {string} revision
 * @returns {Record<string, string>}
 */
function slotVariables(
  slot,
  runtimeRoot,
  cookieFile,
  secretKeyBaseFile,
  webPushPublicKeyFile,
  webPushPrivateKeyFile,
  webPushSubject,
  productionHost,
  revision,
) {
  const releaseCookie = readFileSync(cookieFile, "utf8").trim();
  const secretKeyBase = readFileSync(secretKeyBaseFile, "utf8").trim();
  // Deployment passes the existing runtime VAPID values to both slots
  // unconditionally -- `runtime.exs` fails closed on boot when these are
  // absent, in every slot, on every revision.
  return {
    BNEST_CODEX_WORKING_DIRECTORY: repositoryRoot,
    BNEST_COOKIE_SECURE: "true",
    BNEST_DEPLOY_SLOT: slot,
    BNEST_DEPLOY_WEB_PUSH_PRIVATE_KEY_FILE: webPushPrivateKeyFile,
    BNEST_DEPLOY_WEB_PUSH_PUBLIC_KEY_FILE: webPushPublicKeyFile,
    BNEST_IDENTITY_CUTOVER: "true",
    BNEST_RELEASE_REVISION: revision,
    BNEST_REPOSITORY_ROOT: repositoryRoot,
    BNEST_RUNTIME_ROOT: runtimeRoot,
    BNEST_STABLE: "true",
    BNEST_WEB_PUSH_SUBJECT: webPushSubject,
    PATH: slotSearchPath(process.env["PATH"]),
    PHX_HOST: productionHost,
    PHX_SERVER: "true",
    PORT: String(slots[slot]),
    RELEASE_COOKIE: releaseCookie,
    RELEASE_DISTRIBUTION: "none",
    SECRET_KEY_BASE: secretKeyBase,
  };
}

/**
 * @param {import("./caddy-config.mjs").Slot} slot
 * @param {string} release
 * @param {string} runtimeRoot
 * @param {string} cookieFile
 * @param {string} secretKeyBaseFile
 * @param {string} webPushPublicKeyFile
 * @param {string} webPushPrivateKeyFile
 * @param {string} webPushSubject
 * @param {string} productionHost
 * @param {string} revision
 * @param {string} logPath
 * @param {string} errorPath
 * @returns {string}
 */
function launchAgent(
  slot,
  release,
  runtimeRoot,
  cookieFile,
  secretKeyBaseFile,
  webPushPublicKeyFile,
  webPushPrivateKeyFile,
  webPushSubject,
  productionHost,
  revision,
  logPath,
  errorPath,
) {
  const variables = slotVariables(
    slot,
    runtimeRoot,
    cookieFile,
    secretKeyBaseFile,
    webPushPublicKeyFile,
    webPushPrivateKeyFile,
    webPushSubject,
    productionHost,
    revision,
  );
  const environment = Object.entries(variables)
    .map(
      ([key, value]) => `<key>${key}</key><string>${escapeXml(value)}</string>`,
    )
    .join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${slotLabel(slot)}</string>
  <key>ProgramArguments</key><array><string>${release}/bin/bnest_app</string><string>start</string></array>
  <key>EnvironmentVariables</key><dict>${environment}</dict>
  <key>SoftResourceLimits</key><dict><key>NumberOfFiles</key><integer>4096</integer></dict>
  <key>HardResourceLimits</key><dict><key>NumberOfFiles</key><integer>8192</integer></dict>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${logPath}</string><key>StandardErrorPath</key><string>${errorPath}</string>
</dict></plist>
`;
}

/**
 * @param {import("./caddy-config.mjs").Slot} slot
 */
export function retireSlot(slot) {
  if (state().activeSlot === slot) {
    fail("Refuse to retire the active slot.");
  }
  spawnSync(
    "launchctl",
    ["bootout", `gui/${currentUid()}/${slotLabel(slot)}`],
    { stdio: "ignore" },
  );
}

export function installCaddyService() {
  const agent = caddyLaunchAgent();
  writeAtomic(agent.path, agent.contents);
  const domain = `gui/${currentUid()}`;

  const installed = spawnSync("launchctl", ["print", `${domain}/${label}`], {
    stdio: "ignore",
  });
  if (installed.status === 0) {
    run(caddyBinary(), [
      "reload",
      "--config",
      paths.config,
      "--adapter",
      "caddyfile",
    ]);
  } else {
    run("launchctl", ["bootstrap", domain, agent.path]);
  }
}

/**
 * @param {import("./caddy-config.mjs").Slot} slot
 * @param {import("./deployment-context.mjs").SlotServiceOptions} options
 */
export function installSlotService(slot, options) {
  const plistPath = nodePath.join(
    paths.launchAgents,
    `${slotLabel(slot)}.plist`,
  );
  writeAtomic(
    plistPath,
    launchAgent(
      slot,
      options.release,
      options.runtimeRoot,
      options.cookieFile,
      options.secretKeyBaseFile,
      options.webPushPublicKeyFile,
      options.webPushPrivateKeyFile,
      options.webPushSubject,
      options.productionHost,
      options.revision,
      options.logPath,
      options.errorPath,
    ),
  );

  const domain = `gui/${currentUid()}`;
  spawnSync("launchctl", ["bootout", `${domain}/${slotLabel(slot)}`], {
    stdio: "ignore",
  });
  run("launchctl", ["bootstrap", domain, plistPath]);
}

// `ditto` exists only on macOS; the Linux adapter uses `cp`.
/**
 * @param {string} source
 * @param {string} destination
 */
export function copyRelease(source, destination) {
  run("ditto", [source, destination]);
}
