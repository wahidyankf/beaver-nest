import { writeFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { revision } from "./release-test-support-01.mjs";
import {
  systemdDeployment,
  systemdHome,
  systemdLog,
  systemdRoot,
} from "./release-test-support-05.mjs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { asText } from "./release-test-values.mjs";
import { secretFiles, systemdEnvironment } from "./release-test-support-06.mjs";

export function slotOptions(overrides = {}) {
  return {
    cookieFile: secretFiles.cookie,
    errorPath: path.join(systemdDeployment, "logs", "blue.error.log"),
    logPath: path.join(systemdDeployment, "logs", "blue.log"),
    productionHost: "service.example",
    release: path.join(systemdDeployment, "releases", revision),
    revision,
    runtimeRoot: path.join(systemdDeployment, "runtime"),
    secretKeyBaseFile: secretFiles.secretKeyBase,
    webPushPrivateKeyFile: secretFiles.webPushPrivate,
    webPushPublicKeyFile: secretFiles.webPushPublic,
    webPushSubject: "mailto:synthetic@example.test",
    ...overrides,
  };
}

/**
 * @param {string} name
 * @returns {string}
 */
export function unitFile(name) {
  return path.join(systemdHome, ".config", "systemd", "user", name);
}

export function systemctlCalls() {
  return readFileSync(systemdLog, "utf8").split("\n").filter(Boolean);
}

// The lines of one section of a unit file, without its header.
/**
 * @param {string} unit
 * @param {string} name
 * @returns {string[]}
 */
export function unitSection(unit, name) {
  const section = unit
    .split(/^\[/mu)
    .find((part) => part.startsWith(`${name}]`));
  return section ? section.split("\n") : [];
}

/**
 * @param {string} flag
 * @param {() => unknown} body
 * @returns {Promise<unknown>}
 */
export async function withStubFlag(flag, body) {
  writeFileSync(flag, "");
  try {
    return await body();
  } finally {
    rmSync(flag, { force: true });
  }
}

/**
 * @param {string} text
 * @returns {string}
 */
export function unescapeXml(text) {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

// The EnvironmentVariables dictionary of a launchd plist.
/**
 * @param {string} plist
 * @returns {Record<string, string>}
 */
export function launchdVariables(plist) {
  const dictionaryMatch =
    /<key>EnvironmentVariables<\/key><dict>(?<entries>.*?)<\/dict>/su.exec(
      plist,
    );
  const dictionary = asText(dictionaryMatch?.groups?.["entries"]);
  return Object.fromEntries(
    [
      ...dictionary.matchAll(
        /<key>(?<key>[^<]+)<\/key><string>(?<value>[^<]*)<\/string>/gu,
      ),
    ].map(({ groups }) => [
      asText(groups?.["key"]),
      unescapeXml(groups?.["value"] ?? ""),
    ]),
  );
}

// The Environment lines of a systemd unit, with systemdQuote undone.
/**
 * @param {string} unit
 * @returns {Record<string, string>}
 */
export function unitVariables(unit) {
  return Object.fromEntries(
    [...unit.matchAll(/^Environment="(?<quoted>.*)"$/gmu)].map(({ groups }) => {
      const text = (groups?.["quoted"] ?? "")
        .replaceAll("%%", "%")
        .replaceAll(/\\(?<escaped>.)/gu, "$<escaped>");
      const separator = text.indexOf("=");
      return [text.slice(0, separator), text.slice(separator + 1)];
    }),
  );
}

// Linux promotion. The new Caddyfile is written beside the live one, so the
// rename that installs it stays on one filesystem; /tmp is often another one.
// The child runs the real deploy:promote under a Linux platform preload, with a
// stub caddy that records each configuration path it is given, a stub curl
// that reports the candidate revision as ready, and a private TMPDIR, so any
// temporary file left behind is visible.
export const promotionBin = path.join(systemdRoot, "promotion-bin");

export const promotionCaddyLog = path.join(systemdRoot, "promotion-caddy.log");

export const promotionInvalid = path.join(
  systemdRoot,
  "promotion-caddy-invalid",
);

export const promotionPreload = path.join(systemdRoot, "report-linux.cjs");

mkdirSync(promotionBin, { recursive: true });

writeFileSync(
  path.join(promotionBin, "curl"),
  `#!/bin/sh
case " $* " in
  *" -w "*) printf '200' ;;
  *) printf 'HTTP/1.1 200 OK\\r\\nx-bnest-revision: ${revision}\\r\\n' ;;
esac
`,
  { mode: 0o755 },
);

writeFileSync(
  promotionPreload,
  'Object.defineProperty(process, "platform", { value: "linux" });\n',
);

/**
 * @param {string} name
 * @returns {{ caddyDirectory: string, deployment: string, home: string, temporary: string }}
 */
export function preparePromotion(name) {
  const home = path.join(systemdRoot, `${name}-home`);
  const deployment = path.join(systemdRoot, `${name}-deployment`);
  const temporary = path.join(systemdRoot, `${name}-tmp`);
  const caddyDirectory = path.join(deployment, "caddy");
  mkdirSync(path.join(deployment, "slots"), { recursive: true });
  mkdirSync(caddyDirectory, { recursive: true });
  mkdirSync(temporary, { recursive: true });
  writeFileSync(
    path.join(deployment, "slots", "green.json"),
    `${JSON.stringify({ revision })}\n`,
  );
  const caddy = path.join(home, ".local", "bin");
  mkdirSync(caddy, { recursive: true });
  writeFileSync(
    path.join(caddy, "caddy"),
    `#!/bin/sh
echo "$@" >> "${promotionCaddyLog}"
if [ "$1" = "validate" ] && [ -e "${promotionInvalid}" ]; then exit 1; fi
exit 0
`,
    { mode: 0o755 },
  );
  writeFileSync(promotionCaddyLog, "");
  return { caddyDirectory, deployment, home, temporary };
}

/**
 * @param {{ deployment: string, home: string, temporary: string }} options
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
export function promoteGreen({ deployment, home, temporary }) {
  return spawnSync(
    process.execPath,
    [
      "--require",
      promotionPreload,
      fileURLToPath(new URL("deployment.mjs", import.meta.url)),
      "deploy:promote",
      "--slot",
      "green",
    ],
    {
      encoding: "utf8",
      env: systemdEnvironment({
        BNEST_DEPLOY_ROOT: deployment,
        HOME: home,
        PATH: `${promotionBin}:${process.env["PATH"]}`,
        TMPDIR: temporary,
      }),
    },
  );
}

// The deployment commands below are exercised behind doubles: importing the
// module must not run anything, so the tool is imported dynamically after a
// throwaway deploy root is set for the deployment-support module state. Every
// test passes its own paths seam, so the shared root is never written.
process.env["BNEST_DEPLOY_ROOT"] ??= systemdDeployment;

export const { createDeploymentTool } = await import("./deployment.mjs");

export const worktreeRoot = path.resolve(import.meta.dirname, "../../..");

/**
 * @param {string} relativePath
 * @returns {unknown}
 */
export function readRepoJson(relativePath) {
  /** @type {unknown} */
  const parsed = JSON.parse(
    readFileSync(path.join(worktreeRoot, relativePath), "utf8"),
  );
  return parsed;
}

// Captures everything a command writes to stdout while it runs.
/**
 * @param {() => void} body
 * @returns {string}
 */
export function captureStdout(body) {
  /** @type {string[]} */
  const written = [];
  const original = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk) => {
    written.push(String(chunk));
    return true;
  };
  try {
    body();
  } finally {
    process.stdout.write = original;
  }
  return written.join("");
}
