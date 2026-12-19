import test, { beforeEach } from "node:test";

import {
  systemctlCalls,
  slotOptions,
  unitFile,
  unitSection,
  preparePromotion,
  promoteGreen,
  promotionCaddyLog,
  promotionInvalid,
} from "./release-test-support-02.mjs";
import {
  withEnvironment,
  systemdEnvironment,
} from "./release-test-support-06.mjs";

import assert from "node:assert/strict";

import {
  readFileSync,
  mkdirSync,
  writeFileSync,
  statSync,
  readdirSync,
  rmSync,
  existsSync,
} from "node:fs";

import { revision } from "./release-test-support-01.mjs";
import {
  systemdDeployment,
  systemdRoot,
  systemdLog,
} from "./release-test-support-05.mjs";

import { join, dirname, resolve } from "node:path";

import { spawnSync } from "node:child_process";

import { fileURLToPath } from "node:url";
// oxlint-disable-next-line import/max-dependencies -- the scenario composes several doubles, and one import per double keeps each seam visible
import { asText } from "./release-test-values.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

test("platform: linux selects the systemd adapter", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const { serviceAdapter } = await import("./service-adapter.mjs");
    assert.equal(serviceAdapter("linux"), await import("./systemd.mjs"));
  });
});

test("platform: an unsupported value is refused with a named error", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const { serviceAdapter } = await import("./service-adapter.mjs");
    assert.throws(
      () => serviceAdapter("freebsd"),
      /unsupported platform "freebsd"/u,
    );
  });
});

test("platform: both adapters provide the one interface the orchestrator calls", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const required = [
      "caddyBinary",
      "ensureCaddy",
      "installCaddyService",
      "installSlotService",
      "retireSlot",
      "copyRelease",
    ];
    const adapters = await Promise.all(
      ["./launchd.mjs", "./systemd.mjs"].map(async (adapter) => ({
        adapter,
        module: await import(adapter),
      })),
    );
    for (const { adapter, module } of adapters) {
      for (const name of required)
        assert.equal(
          typeof module[name],
          "function",
          `${adapter} exports ${name}`,
        );
    }
  });
});

test("systemd unit: retires a slot through systemctl --user and refuses the active slot", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    // The refusal reports through the shared failure path, which sets the exit
    // status; restore it so that this expected refusal does not fail the run.
    const savedExitCode = process.exitCode;
    try {
      assert.throws(
        () => systemd.retireSlot("blue"),
        /Refuse to retire the active slot/u,
      );
    } finally {
      process.exitCode = savedExitCode;
    }
    systemd.retireSlot("green");
    assert.deepEqual(systemctlCalls(), [
      "--user disable --now bnest-app-green.service",
    ]);
  });
});

test("systemd unit: starts the slot and Caddy units in the deployment root, not the home directory", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    systemd.installSlotService("blue", slotOptions());
    systemd.installCaddyService();
    // Erlang writes erl_crash.dump to the working directory. A unit with none
    // inherits the user's home directory, so the root must be named.
    for (const unit of [systemd.unitNames.blue, systemd.unitNames.caddy]) {
      const text = readFileSync(unitFile(unit), "utf8");
      assert.ok(
        unitSection(text, "Service").includes(
          `WorkingDirectory=${systemdDeployment}`,
        ),
        `${unit} sets its working directory to the deployment root`,
      );
    }
  });
});

test("systemd unit: copies a release tree with its file modes intact", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    const source = join(systemdRoot, "copy-source");
    const destination = join(systemdRoot, "copy-destination");
    mkdirSync(join(source, "bin"), { recursive: true });
    writeFileSync(join(source, "bin", "bnest_app"), "#!/bin/sh\n", {
      mode: 0o755,
    });
    systemd.copyRelease(source, destination);
    const copied = join(destination, "bin", "bnest_app");
    assert.equal(readFileSync(copied, "utf8"), "#!/bin/sh\n");
    assert.equal(statSync(copied).mode & 0o777, 0o755);
  });
});

test("systemd unit: creates a missing releases parent before copying a release", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    // A fresh deploy root has no releases/ folder yet. macOS ditto creates it;
    // cp -a does not, so the adapter must.
    const source = join(systemdRoot, "fresh-source");
    const freshRoot = join(systemdRoot, "fresh-deploy-root");
    const destination = join(freshRoot, "releases", revision);
    mkdirSync(join(source, "bin"), { recursive: true });
    writeFileSync(join(source, "bin", "bnest_app"), "#!/bin/sh\n", {
      mode: 0o755,
    });
    systemd.copyRelease(source, destination);
    assert.equal(
      readFileSync(join(destination, "bin", "bnest_app"), "utf8"),
      "#!/bin/sh\n",
    );
    assert.equal(statSync(join(freshRoot, "releases")).mode & 0o777, 0o700);
  });
});

test("fail-closed: an unsupported platform stops the tool before any file is written", () => {
  // A child process reports `freebsd` as its platform, so the real startup
  // path runs. The command is deliberately not a real one: it touches no
  // network and no service, and the home and deployment roots must stay empty.
  const home = join(systemdRoot, "fail-closed-home");
  const deployment = join(systemdRoot, "fail-closed-deployment");
  mkdirSync(home, { recursive: true });
  mkdirSync(deployment, { recursive: true });
  const preload = join(systemdRoot, "report-freebsd.cjs");
  writeFileSync(
    preload,
    'Object.defineProperty(process, "platform", { value: "freebsd" });\n',
  );
  const result = spawnSync(
    process.execPath,
    [
      "--require",
      preload,
      fileURLToPath(new URL("./deployment.mjs", import.meta.url)),
      "fail-closed-probe",
    ],
    {
      encoding: "utf8",
      env: systemdEnvironment({ HOME: home, BNEST_DEPLOY_ROOT: deployment }),
    },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unsupported platform "freebsd"/u);
  assert.deepEqual(readdirSync(home, { recursive: true }), []);
  assert.deepEqual(readdirSync(deployment, { recursive: true }), []);
});

test("systemd caddy: validates and renames a Caddyfile written beside the live one", () => {
  const promotion = preparePromotion("promote");
  const result = promoteGreen(promotion);
  assert.equal(result.status, 0, result.stderr);

  const calls = readFileSync(promotionCaddyLog, "utf8")
    .split("\n")
    .filter(Boolean);
  const configPaths = calls.map((call) => call.match(/--config (\S+)/u)?.[1]);
  for (const [index, call] of calls.entries()) {
    if (!/^(validate|reload) /u.test(call)) continue;
    assert.equal(
      dirname(asText(configPaths[index])),
      promotion.caddyDirectory,
      `${call.split(" ")[0]} reads the candidate beside the live Caddyfile`,
    );
  }
  assert.match(
    readFileSync(join(promotion.caddyDirectory, "Caddyfile"), "utf8"),
    /reverse_proxy 127\.0\.0\.1:4001/u,
  );
  assert.deepEqual(readdirSync(promotion.caddyDirectory), ["Caddyfile"]);
  assert.deepEqual(readdirSync(promotion.temporary), []);
});

test("systemd caddy: a failed validation leaves the live Caddyfile and no temporary file", () => {
  const promotion = preparePromotion("promote-invalid");
  const live = join(promotion.caddyDirectory, "Caddyfile");
  writeFileSync(live, "previous configuration\n");
  writeFileSync(promotionInvalid, "");
  let result;
  try {
    result = promoteGreen(promotion);
  } finally {
    rmSync(promotionInvalid, { force: true });
  }
  assert.notEqual(result.status, 0);
  assert.equal(readFileSync(live, "utf8"), "previous configuration\n");
  assert.deepEqual(readdirSync(promotion.caddyDirectory), ["Caddyfile"]);
  assert.deepEqual(readdirSync(promotion.temporary), []);
  assert.equal(existsSync(join(promotion.deployment, "state.json")), false);
});

// The release build must not run in the checkout the release tool runs from:
// pnpm install and the Mix build write into the tree, and a dirty source makes
// release:run refuse. A stub pnpm records any build command that starts.
test("release build: refuses the release checkout itself as its worktree before any build command", () => {
  const home = join(systemdRoot, "build-guard-home");
  const deployment = join(systemdRoot, "build-guard-deployment");
  const bin = join(systemdRoot, "build-guard-bin");
  const pnpmLog = join(systemdRoot, "build-guard-pnpm.log");
  mkdirSync(home, { recursive: true });
  mkdirSync(deployment, { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(bin, "pnpm"),
    `#!/bin/sh\necho "$@" >> "${pnpmLog}"\nexit 1\n`,
    { mode: 0o755 },
  );
  const checkout = resolve(import.meta.dirname, "../../..");
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("./deployment.mjs", import.meta.url)),
      "release:build",
    ],
    {
      encoding: "utf8",
      env: systemdEnvironment({
        BNEST_DEPLOY_ROOT: deployment,
        BNEST_DEPLOY_WORKTREE: checkout,
        HOME: home,
        PATH: `${bin}:${process.env["PATH"]}`,
      }),
    },
  );
  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    /BNEST_DEPLOY_WORKTREE must be an isolated Git worktree/u,
  );
  assert.equal(existsSync(pnpmLog), false);
});
