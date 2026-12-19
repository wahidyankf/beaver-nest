import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  existsSync,
} from "node:fs";
import nodePath from "node:path";
import { tmpdir } from "node:os";
import {
  worktreeRoot,
  createDeploymentTool,
} from "./release-test-support-02.mjs";
import { spawnSync } from "node:child_process";

// Captures everything a command writes to stderr while it runs.
/**
 * @param {() => void} body
 * @returns {string}
 */
export function captureStderr(body) {
  /** @type {string[]} */
  const written = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk) => {
    written.push(String(chunk));
    return true;
  };
  try {
    body();
  } finally {
    process.stderr.write = original;
  }
  return written.join("");
}

// Runs a deployment command that is expected to fail through fail(): asserts
// the exit status and returns the thrown error. The exit status is restored,
// so one expected refusal cannot fail the run.
/**
 * @param {() => unknown} body
 * @returns {unknown}
 */
export function expectDeploymentFailure(body) {
  const savedExitCode = process.exitCode;
  process.exitCode = undefined;
  try {
    body();
  } catch (error) {
    assert.equal(process.exitCode, 1);
    return error;
  } finally {
    process.exitCode = savedExitCode;
  }
  assert.fail("expected the deployment command to fail");
}

// A paths seam pointing at an isolated temp root, mirroring the layout the
// deployment-support module builds from BNEST_DEPLOY_ROOT.
/**
 * @param {string} root
 * @returns {{ config: string, launchAgents: string, logs: string, releases: string, slots: string, state: string }}
 */
export function makeDeploymentPaths(root) {
  mkdirSync(nodePath.join(root, "slots"), { recursive: true });
  mkdirSync(nodePath.join(root, "logs"), { recursive: true });
  mkdirSync(nodePath.join(root, "caddy"), { recursive: true });
  return {
    config: nodePath.join(root, "caddy", "Caddyfile"),
    launchAgents: nodePath.join(root, "launch-agents"),
    logs: nodePath.join(root, "logs"),
    releases: nodePath.join(root, "releases"),
    slots: nodePath.join(root, "slots"),
    state: nodePath.join(root, "state.json"),
  };
}

/**
 * @param {string} name
 * @returns {string}
 */
export function deploymentTempRoot(name) {
  return mkdtempSync(nodePath.join(tmpdir(), `bnest-deploy-${name}-`));
}

// Every deployment integration test puts the host's service managers and
// Homebrew on PATH as doubles. The adapter for this host runs one of them, and
// the darwin adapter asks brew for the Caddy prefix, so no test reaches a real
// launchd domain, systemd unit, Homebrew, or the Caddy admin port. Each double
// logs its arguments to <root>/<name>.log.
/**
 * @param {string} bin
 * @param {string} root
 */
export function hostServiceDoubles(bin, root) {
  const prefix = nodePath.join(root, "brew-prefix");
  mkdirSync(nodePath.join(prefix, "bin"), { recursive: true });
  writeFileSync(nodePath.join(prefix, "bin", "caddy"), "#!/bin/sh\nexit 0\n", {
    mode: 0o755,
  });
  mkdirSync(bin, { recursive: true });
  const doubles = {
    brew: `[ "$1 $2" = "--prefix caddy" ] && echo "${prefix}"\nexit 0`,
    launchctl: "exit 0",
    systemctl: "exit 0",
  };
  for (const [name, body] of Object.entries(doubles)) {
    writeFileSync(
      nodePath.join(bin, name),
      `#!/bin/sh\necho "$@" >> "${nodePath.join(root, `${name}.log`)}"\n${body}\n`,
      { mode: 0o755 },
    );
  }
}

// A service double that records every adapter call and answers like a healthy
// platform: the Caddy binary is a stub on PATH, slots start, nothing retires.
/**
 * @param {unknown[]} calls
 * @returns {{ caddyBinary: () => string, ensureCaddy: () => unknown, installCaddyService: () => unknown, installSlotService: (slot: string, options: object) => unknown, copyRelease: (source: string, destination: string) => unknown, retireSlot: (slot: string) => unknown }}
 */
export function recordingService(calls) {
  return {
    caddyBinary: () => "caddy",
    copyRelease: (source, destination) =>
      calls.push(["copy-release", source, destination]),
    ensureCaddy: () => calls.push("ensure-caddy"),
    installCaddyService: () => calls.push("install-caddy-service"),
    installSlotService: (slot, options) =>
      calls.push(["install-slot", slot, options]),
    retireSlot: (slot) => calls.push(["retire-slot", slot]),
  };
}

// The refusal text the spec states, read from its scenario, so the tool, the BE
// model, and the spec cannot drift apart without a failing test.
export function removedModeMessage() {
  const feature = readFileSync(
    new URL(
      "../../../specs/apps/bnest/app-be/behaviours/release_and_deploy.feature",
      import.meta.url,
    ),
    "utf8",
  );
  const scenario = feature.indexOf(
    "Scenario: release:run fails closed when --mode is passed at all",
  );
  assert.notEqual(scenario, -1, "the spec names the removed-mode scenario");
  const message = /its stderr says "(?<message>[^"]+)"/u.exec(
    feature.slice(scenario),
  )?.groups?.["message"];
  assert.ok(message, "the removed-mode scenario states its refusal text");
  return message;
}

// A deployment tool with recording run/read doubles over an isolated temp
// root. Secrets and origins come from the environment the tests set.
/**
 * @param {{ commandArguments: readonly string[], serviceCalls: unknown[], runs: { command: string, args: readonly string[], env?: Record<string, string | undefined> | undefined }[], reads: string[] }} options
 * @returns {{ paths: ReturnType<typeof makeDeploymentPaths>, root: string, tool: import("./deployment-context.mjs").DeploymentTool }}
 */
export function isolatedDeploymentTool({
  commandArguments,
  serviceCalls,
  runs,
  reads,
}) {
  const root = deploymentTempRoot("deploy-unit");
  const paths = makeDeploymentPaths(root);
  const service = recordingService(serviceCalls);
  const tool = createDeploymentTool({
    commandArguments,
    deploymentRoot: root,
    paths,
    // A recording double over the real temp files: every read is observed,
    // and cookie and secret files keep their own contents.
    readFileSync: (path, encoding) => {
      reads.push(path);
      return readFileSync(path, encoding);
    },
    /**
     * @param {string} command
     * @param {readonly string[]} args
     * @param {{ env?: Record<string, string | undefined> | undefined }} [options]
     * @returns {{ status: number, stdout: string }}
     */
    run: (command, args, options = {}) => {
      runs.push({ args, command, env: options.env });
      return { status: 0, stdout: "" };
    },
    service,
  });
  return { paths, root, tool };
}

/**
 * @param {string} root
 * @returns {{ cookie: string, secret: string }}
 */
export function deploymentSecrets(root) {
  const secrets = nodePath.join(root, "secrets");
  mkdirSync(secrets, { recursive: true });
  const cookie = nodePath.join(secrets, "release.cookie");
  const secret = nodePath.join(secrets, "secret_key_base");
  writeFileSync(cookie, "synthetic-cookie\n");
  writeFileSync(secret, "synthetic-secret\n");
  return { cookie, secret };
}

/**
 * @param {string} root
 * @param {Record<string, string>} secrets
 * @returns {Record<string, string | undefined>}
 */
export function completeDeployEnv(root, secrets) {
  return {
    BNEST_DEPLOY_COOKIE_FILE: secrets["cookie"],
    BNEST_DEPLOY_SECRET_KEY_BASE_FILE: secrets["secret"],
    BNEST_DEPLOY_WEB_PUSH_PRIVATE_KEY_FILE: secrets["secret"],
    BNEST_DEPLOY_WEB_PUSH_PUBLIC_KEY_FILE: secrets["cookie"],
    BNEST_PRODUCTION_ORIGIN: "https://service.example",
    BNEST_RUNTIME_ROOT: nodePath.join(root, "runtime"),
    BNEST_WEB_PUSH_SUBJECT: "mailto:synthetic@example.test",
  };
}

// Without a working bwrap the integration run refuses: it prints DENIAL-UNAVAILABLE and never runs mix.
/**
 * @param {string} directory
 */
export function refusedWithoutDenial(directory) {
  const marker = nodePath.join(directory, "mix-ran");
  writeFileSync(
    nodePath.join(directory, "mix"),
    `#!/bin/sh\necho ran > "${marker}"\n`,
    {
      mode: 0o755,
    },
  );
  const result = spawnSync(
    "/bin/bash",
    [
      nodePath.join(
        worktreeRoot,
        "apps/bnest-app/tools/test-integration-denied.sh",
      ),
    ],
    { encoding: "utf8", env: { PATH: directory }, timeout: 30_000 },
  );
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stderr, /DENIAL-UNAVAILABLE/u);
  assert.match(result.stderr, /bwrap/u);
  assert.equal(existsSync(marker), false, "mix must not run without denial");
}

// A cold checkout must compile before the denial, because a precompiled NIF download needs the network. The fake
// bwrap logs "denied" and marks its child as inside the denial; the fake mix logs each call with where it ran.
/**
 * @param {boolean} withBwrap
 * @returns {string}
 */
export function fakeMixAndBwrap(withBwrap) {
  const directory = mkdtempSync(nodePath.join(tmpdir(), "bnest-denial-order-"));
  writeFileSync(
    nodePath.join(directory, "mix"),
    [
      "#!/bin/sh",
      // The \u{7B} escape is the `{` of the shell's own default-value expansion.
      `printf '%s mix %s MIX_ENV=%s BNEST_TEST_LAYER=%s\\n' "$\u{7B}FAKE_WHERE:-outside}" "$*" "$MIX_ENV" "$BNEST_TEST_LAYER" >> "$FAKE_LOG"`,
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  if (withBwrap) {
    writeFileSync(
      nodePath.join(directory, "bwrap"),
      [
        "#!/bin/sh",
        "shift 8",
        'if [ "$#" -eq 1 ] && [ "$1" = true ]; then exit 0; fi',
        String.raw`printf 'denied\n' >> "$FAKE_LOG"`,
        "FAKE_WHERE=inside",
        "export FAKE_WHERE",
        'exec "$@"',
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
  }
  return directory;
}
