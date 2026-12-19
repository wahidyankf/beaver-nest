import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import {
  deploymentRoot,
  paths,
  run,
  writeAtomic,
} from "./deployment-support.mjs";
import {
  resetFailed,
  serviceActive,
  systemctl,
  unitNames,
  unitPath,
} from "./systemd-units.mjs";

// The pin is the one in beaver-nest's scheduled quality gates; a test holds
// this copy equal to that workflow.
const caddyVersion = "2.11.4";

// The installed binary is owner-writable and world-executable.
const executableMode = 0o755;

const caddySha512 =
  "8220d1f013b6f27510247b2360c9e0ca9f018feebd82515f07635318b34ff9777ccc8fd0b6e6f2486ce3a33fe389fbb7db12d05baa474f4587509fb4f5ebf1c9";

export function caddyBinary() {
  return path.join(homedir(), ".local", "bin", "caddy");
}

// Installs the pinned Caddy when it is missing. The architecture is checked
// before the download, and the archive's digest before anything is extracted
// or copied into place. The pin is the linux amd64 build only.
export function ensureCaddy(architecture = process.arch) {
  const binary = caddyBinary();
  if (existsSync(binary)) {
    return;
  }
  if (architecture !== "x64") {
    throw new Error(
      `Caddy ${caddyVersion} is pinned for linux x64 only; this host is ${architecture}.`,
    );
  }
  const directory = mkdtempSync(path.join(tmpdir(), "bnest-caddy-"));
  try {
    const archive = path.join(directory, "caddy.tar.gz");
    run("curl", [
      "--fail",
      "--silent",
      "--show-error",
      "--location",
      "--output",
      archive,
      `https://github.com/caddyserver/caddy/releases/download/v${caddyVersion}/caddy_${caddyVersion}_linux_amd64.tar.gz`,
    ]);
    const digest = createHash("sha512")
      .update(readFileSync(archive))
      .digest("hex");
    if (digest !== caddySha512) {
      throw new Error("Caddy archive does not match its pinned sha512.");
    }
    run("tar", [
      "--extract",
      "--gzip",
      "--file",
      archive,
      "--directory",
      directory,
      "caddy",
    ]);
    mkdirSync(path.dirname(binary), { recursive: true });
    copyFileSync(path.join(directory, "caddy"), binary);
    chmodSync(binary, executableMode);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}

// Both the Caddy and slot units use this restart policy, which matches launchd's
// KeepAlive: a crash restarts after five seconds, and the start limit is off, so
// no run of crashes ends the restarts. systemd's default limit (five starts in
// ten seconds) would leave the unit failed.
//
// Both units start in the deployment root, which exists before either starts
// and is never retired, unlike a release directory. Without it, a crash dump
// lands in the user's home directory.
/**
 * @returns {string}
 */
function caddyUnit() {
  return [
    "[Unit]",
    "Description=Bnest Caddy reverse proxy",
    "StartLimitIntervalSec=0",
    "",
    "[Service]",
    "Type=simple",
    `WorkingDirectory=${deploymentRoot}`,
    `ExecStart=${caddyBinary()} run --config ${paths.config} --adapter caddyfile`,
    `ExecReload=${caddyBinary()} reload --config ${paths.config} --adapter caddyfile`,
    "Restart=always",
    "RestartSec=5",
    `StandardOutput=append:${path.join(paths.logs, "caddy.log")}`,
    `StandardError=append:${path.join(paths.logs, "caddy.error.log")}`,
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

export function installCaddyService() {
  const unit = unitNames.caddy;
  writeAtomic(unitPath(unit), caddyUnit());
  systemctl("daemon-reload");
  if (serviceActive(unit)) {
    systemctl("reload", unit);
  } else {
    resetFailed(unit);
    systemctl("enable", "--now", unit);
  }
}
