import { writeFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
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
    release: join(systemdDeployment, "releases", revision),
    runtimeRoot: join(systemdDeployment, "runtime"),
    cookieFile: secretFiles.cookie,
    secretKeyBaseFile: secretFiles.secretKeyBase,
    webPushPublicKeyFile: secretFiles.webPushPublic,
    webPushPrivateKeyFile: secretFiles.webPushPrivate,
    webPushSubject: "mailto:synthetic@example.test",
    productionHost: "service.example",
    revision,
    logPath: join(systemdDeployment, "logs", "blue.log"),
    errorPath: join(systemdDeployment, "logs", "blue.error.log"),
    ...overrides,
  };
}

/**
 * @param {string} name
 * @returns {string}
 */
export function unitFile(name) {
  return join(systemdHome, ".config", "systemd", "user", name);
}

export function systemctlCalls() {
  return readFileSync(systemdLog, "utf8").split("\n").filter(Boolean);
}

// The lines of one section of a unit file, without its header.
/**
 * @param {string} unit
 * @param {string} name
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
  const dictionaryMatch = plist.match(
    /<key>EnvironmentVariables<\/key><dict>(.*?)<\/dict>/su,
  );
  const dictionary = asText(dictionaryMatch?.[1]);
  return Object.fromEntries(
    [
      ...dictionary.matchAll(/<key>([^<]+)<\/key><string>([^<]*)<\/string>/gu),
    ].map(([, key, value]) => [key, unescapeXml(value ?? "")]),
  );
}

// The Environment lines of a systemd unit, with systemdQuote undone.
/**
 * @param {string} unit
 * @returns {Record<string, string>}
 */
export function unitVariables(unit) {
  return Object.fromEntries(
    [...unit.matchAll(/^Environment="(.*)"$/gmu)].map(([, quoted]) => {
      const text = (quoted ?? "")
        .replaceAll("%%", "%")
        .replaceAll(/\\(.)/gu, "$1");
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
export const promotionBin = join(systemdRoot, "promotion-bin");

export const promotionCaddyLog = join(systemdRoot, "promotion-caddy.log");

export const promotionInvalid = join(systemdRoot, "promotion-caddy-invalid");

export const promotionPreload = join(systemdRoot, "report-linux.cjs");

mkdirSync(promotionBin, { recursive: true });

writeFileSync(
  join(promotionBin, "curl"),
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
 */
export function preparePromotion(name) {
  const home = join(systemdRoot, `${name}-home`);
  const deployment = join(systemdRoot, `${name}-deployment`);
  const temporary = join(systemdRoot, `${name}-tmp`);
  const caddyDirectory = join(deployment, "caddy");
  mkdirSync(join(deployment, "slots"), { recursive: true });
  mkdirSync(caddyDirectory, { recursive: true });
  mkdirSync(temporary, { recursive: true });
  writeFileSync(
    join(deployment, "slots", "green.json"),
    `${JSON.stringify({ revision })}\n`,
  );
  const caddy = join(home, ".local", "bin");
  mkdirSync(caddy, { recursive: true });
  writeFileSync(
    join(caddy, "caddy"),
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
 */
export function promoteGreen({ deployment, home, temporary }) {
  return spawnSync(
    process.execPath,
    [
      "--require",
      promotionPreload,
      fileURLToPath(new URL("./deployment.mjs", import.meta.url)),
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

export const worktreeRoot = resolve(import.meta.dirname, "../../..");

/**
 * @param {string} relativePath
 */
export function readRepoJson(relativePath) {
  return JSON.parse(readFileSync(join(worktreeRoot, relativePath), "utf8"));
}

// Captures everything a command writes to stdout while it runs.
/**
 * @param {() => void} body
 * @returns {string}
 */
export function captureStdout(body) {
  /** @type {string[]} */
  const written = [];
  const original = process.stdout.write;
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
