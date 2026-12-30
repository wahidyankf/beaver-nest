import { writeFileSync, mkdirSync } from "node:fs";
import nodePath from "node:path";
import {
  systemdBin,
  systemdDeployment,
  systemdHome,
} from "./release-test-support-05.mjs";

// The macOS adapter runs in one test, so its launchctl calls need a stub too.
writeFileSync(nodePath.join(systemdBin, "launchctl"), "#!/bin/sh\nexit 0\n", {
  mode: 0o755,
});

mkdirSync(nodePath.join(systemdDeployment, "secrets"), {
  mode: 0o700,
  recursive: true,
});

mkdirSync(nodePath.join(systemdDeployment, "logs"), { recursive: true });

mkdirSync(systemdHome, { recursive: true });

/**
 * @param {string} name
 * @param {string} value
 * @returns {string}
 */
export function writeSecret(name, value) {
  const path = nodePath.join(systemdDeployment, "secrets", name);
  writeFileSync(path, `${value}\n`, { mode: 0o600 });
  return path;
}

export const syntheticSecrets = {
  cookie: "synthetic-cookie-value",
  secretKeyBase: "synthetic-secret-key-base-value",
};

export const secretFiles = {
  cookie: writeSecret("release.cookie", syntheticSecrets.cookie),
  secretKeyBase: writeSecret("secret_key_base", syntheticSecrets.secretKeyBase),
  webPushPrivate: writeSecret("web_push_private_key", "synthetic-private-key"),
  webPushPublic: writeSecret("web_push_public_key", "synthetic-public-key"),
};

export function systemdEnvironment(overrides = {}) {
  return {
    BNEST_DEPLOY_ROOT: systemdDeployment,
    HOME: systemdHome,
    PATH: `${systemdBin}:${process.env["PATH"]}`,
    ...overrides,
  };
}

/**
 * @param {Record<string, string | undefined>} variables
 * @param {() => unknown} body
 * @returns {Promise<unknown>}
 */
export async function withEnvironment(variables, body) {
  const saved = Object.fromEntries(
    Object.keys(variables).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, variables);
  try {
    return await body();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
  }
}
