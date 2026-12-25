import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { normalizeProductionOrigin } from "./production-origin.mjs";
import {
  slotOptions,
  unitFile,
  unitSection,
  systemctlCalls,
  withStubFlag,
  launchdVariables,
  unitVariables,
} from "./release-test-support-02.mjs";
import {
  withEnvironment,
  syntheticSecrets,
  systemdEnvironment,
  writeSecret,
} from "./release-test-support-06.mjs";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import {
  systemdBin,
  systemdDeployment,
  systemdUnknown,
  systemdInactive,
  systemdLog,
} from "./release-test-support-05.mjs";
import path from "node:path";
import { asText, permissionBits } from "./release-test-values.mjs";

// Unit files and the secrets EnvironmentFile are readable by their owner only.
const ownerOnlyMode = 0o600;

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

await test("accepts only a bare HTTPS production origin", () => {
  assert.deepEqual(normalizeProductionOrigin("https://service.example"), {
    host: "service.example",
    origin: "https://service.example",
  });
  for (const value of [
    "http://service.example",
    "https://user@service.example",
    "https://service.example/path",
    "https://service.example?query=1",
    "https://service.example/#fragment",
    "not-an-origin",
  ]) {
    assert.throws(() => normalizeProductionOrigin(value), /HTTPS origin/u);
  }
});

await test("systemd unit: writes the slot unit with restart-always and the plist's open-file limits", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    systemd.installSlotService("blue", slotOptions());
    const unit = readFileSync(unitFile(systemd.unitNames.blue), "utf8");
    assert.match(unit, /^Restart=always$/mu);
    assert.ok(unitSection(unit, "Service").includes("RestartSec=5"));
    assert.ok(unitSection(unit, "Unit").includes("StartLimitIntervalSec=0"));
    assert.match(unit, /^LimitNOFILE=4096:8192$/mu);
    assert.doesNotMatch(unit, /KeepAlive/u);
    assert.match(unit, /^ExecStart=.*bin\/bnest_app"? start$/mu);
    assert.match(unit, /PHX_SERVER=true/u);
    assert.deepEqual(systemctlCalls(), [
      "--user daemon-reload",
      "--user enable bnest-app-blue.service",
      "--user reset-failed bnest-app-blue.service",
      "--user restart bnest-app-blue.service",
    ]);
  });
});

await test("systemd unit: still restarts a slot when reset-failed reports the unit unknown", async () => {
  await withEnvironment(systemdEnvironment(), () =>
    withStubFlag(systemdUnknown, async () => {
      const systemd = await import("./systemd.mjs");
      systemd.installSlotService("blue", slotOptions());
      assert.deepEqual(systemctlCalls(), [
        "--user daemon-reload",
        "--user enable bnest-app-blue.service",
        "--user reset-failed bnest-app-blue.service",
        "--user restart bnest-app-blue.service",
      ]);
    }),
  );
});

await test("systemd unit: holds no secret value and reads the secrets from a mode 600 EnvironmentFile", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    systemd.installSlotService("blue", slotOptions());
    const unit = readFileSync(unitFile(systemd.unitNames.blue), "utf8");
    for (const value of Object.values(syntheticSecrets)) {
      assert.equal(unit.includes(value), false);
    }
    assert.match(unit, /^EnvironmentFile=/mu);
    const environmentFileMatch = /^EnvironmentFile=(?<file>.+)$/mu.exec(unit);
    const environmentFile = asText(
      environmentFileMatch?.groups?.["file"],
    ).replace(/^"(?<unquoted>.*)"$/u, "$<unquoted>");
    const contents = readFileSync(environmentFile, "utf8");
    assert.match(contents, /RELEASE_COOKIE=/u);
    assert.ok(contents.includes(syntheticSecrets.cookie));
    assert.equal(permissionBits(statSync(environmentFile).mode), ownerOnlyMode);
  });
});

await test("systemd unit: puts a PATH that names node's directory in the unit", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    systemd.installSlotService("blue", slotOptions());
    const unit = readFileSync(unitFile(systemd.unitNames.blue), "utf8");
    const pathLine = /^Environment="PATH=(?<searchPath>.*)"$/mu.exec(unit);
    assert.ok(pathLine, "the unit carries an Environment PATH line");
    assert.ok(
      (pathLine.groups?.["searchPath"] ?? "")
        .split(":")
        .includes(path.dirname(process.execPath)),
      "the PATH names the directory of the node that runs the tool",
    );
  });
});

await test("systemd unit: omits Volta paths while retaining pinned node and other absolute paths", async () => {
  const inherited = [
    "/opt/tools/bin",
    "/synthetic/home/.volta/bin",
    "/synthetic/home/.volta/tools/image/node/bin",
    "/opt/.volta-cache/bin",
    "relative/bin",
    "/usr/bin",
    "/opt/tools/bin",
  ].join(":");
  await withEnvironment(
    { BNEST_DEPLOY_ROOT: systemdDeployment, PATH: inherited },
    async () => {
      const systemd = await import("./systemd.mjs");
      const unit = systemd.slotUnit("blue", slotOptions());
      const match = /^Environment="PATH=(?<searchPath>.*)"$/mu.exec(unit);
      assert.ok(match, "the unit carries an Environment PATH line");
      const actual = (match.groups?.["searchPath"] ?? "").split(":");
      const expected = [
        ...new Set([
          path.dirname(process.execPath),
          "/opt/tools/bin",
          "/opt/.volta-cache/bin",
          "/usr/bin",
        ]),
      ];
      assert.deepEqual(actual, expected);
    },
  );
});

await test("systemd unit: refuses a Volta-owned node executable", async () => {
  await withEnvironment(
    { BNEST_DEPLOY_ROOT: systemdDeployment, PATH: "/usr/bin:/bin" },
    async () => {
      const systemd = await import("./systemd.mjs");
      const descriptor = Object.getOwnPropertyDescriptor(process, "execPath");
      assert.ok(descriptor);
      const previousExitCode = process.exitCode;
      try {
        Object.defineProperty(process, "execPath", {
          ...descriptor,
          value: "/synthetic/home/.volta/bin/node",
        });
        assert.throws(
          () => systemd.slotUnit("blue", slotOptions()),
          /Refuse a Volta-owned node executable/u,
        );
      } finally {
        Object.defineProperty(process, "execPath", descriptor);
        process.exitCode = previousExitCode;
      }
    },
  );
});

await test("systemd unit: refusing Volta leaves a retained slot untouched", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    const { paths } = await import("./deployment-support.mjs");
    systemd.installSlotService("blue", slotOptions());
    const environmentFile = path.join(paths.slots, "blue.env");
    const unitPath = unitFile(systemd.unitNames.blue);
    const metadataFile = path.join(paths.slots, "blue.json");
    writeFileSync(metadataFile, '{"revision":"synthetic-retained"}\n');
    const originalEnvironment = readFileSync(environmentFile);
    const originalUnit = readFileSync(unitPath);
    const originalMetadata = readFileSync(metadataFile);
    const originalEntries = readdirSync(paths.slots).toSorted();
    const rotated = slotOptions({
      cookieFile: writeSecret("rotated.cookie", "synthetic-rotated-cookie"),
      secretKeyBaseFile: writeSecret("rotated.key", "synthetic-rotated-key"),
    });
    writeFileSync(systemdLog, "");
    const descriptor = Object.getOwnPropertyDescriptor(process, "execPath");
    assert.ok(descriptor);
    const previousExitCode = process.exitCode;
    try {
      Object.defineProperty(process, "execPath", {
        ...descriptor,
        value: "/synthetic/home/.volta/bin/node",
      });
      assert.throws(
        () => systemd.installSlotService("blue", rotated),
        /Refuse a Volta-owned node executable/u,
      );
      assert.deepEqual(readFileSync(environmentFile), originalEnvironment);
      assert.deepEqual(readFileSync(unitPath), originalUnit);
      assert.deepEqual(readFileSync(metadataFile), originalMetadata);
      assert.deepEqual(readdirSync(paths.slots).toSorted(), originalEntries);
      assert.deepEqual(systemctlCalls(), []);
    } finally {
      Object.defineProperty(process, "execPath", descriptor);
      process.exitCode = previousExitCode;
    }
  });
});

await test("launchd plist: omits Volta paths while retaining other absolute paths", async () => {
  const inherited = [
    "/opt/tools/bin",
    "/synthetic/home/.volta/bin",
    "/synthetic/home/.volta/tools/image/node/bin",
    "/opt/.volta-cache/bin",
    "/usr/bin",
  ].join(":");
  // The stub launchctl comes first, so the real installSlotService runs.
  await withEnvironment(
    systemdEnvironment({ PATH: `${systemdBin}:${inherited}` }),
    async () => {
      const launchd = await import("./launchd.mjs");
      const { paths } = await import("./deployment-support.mjs");
      launchd.installSlotService("blue", slotOptions());
      const plist = readFileSync(
        path.join(paths.launchAgents, "com.bnest.app.blue.plist"),
        "utf8",
      );
      const searchPath = launchdVariables(plist)["PATH"] ?? "";
      assert.deepEqual(searchPath.split(":"), [
        ...new Set([
          path.dirname(process.execPath),
          systemdBin,
          "/opt/tools/bin",
          "/opt/.volta-cache/bin",
          "/usr/bin",
        ]),
      ]);
    },
  );
});

/**
 * Runs body with process.execPath replaced, then restores it and the exit code.
 * @param {string} execPath
 * @param {() => unknown} body
 * @returns {Promise<unknown>}
 */
async function withExecPath(execPath, body) {
  const descriptor = Object.getOwnPropertyDescriptor(process, "execPath");
  assert.ok(descriptor);
  const previousExitCode = process.exitCode;
  try {
    Object.defineProperty(process, "execPath", {
      ...descriptor,
      value: execPath,
    });
    return await body();
  } finally {
    Object.defineProperty(process, "execPath", descriptor);
    process.exitCode = previousExitCode;
  }
}

await test("launchd plist: puts the node directory first when Volta holds every node entry", async () => {
  const inherited = [
    "/synthetic/home/.volta/bin",
    "/synthetic/home/.volta/tools/image/node/bin",
    "/opt/tools/bin",
    "/usr/bin",
  ].join(":");
  await withEnvironment(
    systemdEnvironment({ PATH: `${systemdBin}:${inherited}` }),
    () =>
      withExecPath("/synthetic/opt/node/bin/node", async () => {
        const launchd = await import("./launchd.mjs");
        const { paths } = await import("./deployment-support.mjs");
        launchd.installSlotService("blue", slotOptions());
        const plist = readFileSync(
          path.join(paths.launchAgents, "com.bnest.app.blue.plist"),
          "utf8",
        );
        assert.deepEqual((launchdVariables(plist)["PATH"] ?? "").split(":"), [
          "/synthetic/opt/node/bin",
          systemdBin,
          "/opt/tools/bin",
          "/usr/bin",
        ]);
      }),
  );
});

await test("launchd plist: refuses a Volta-owned node executable and leaves the retained plist untouched", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const launchd = await import("./launchd.mjs");
    const { paths } = await import("./deployment-support.mjs");
    launchd.installSlotService("blue", slotOptions());
    const plistPath = path.join(paths.launchAgents, "com.bnest.app.blue.plist");
    const original = readFileSync(plistPath);
    const rotated = slotOptions({
      cookieFile: writeSecret(
        "launchd-rotated.cookie",
        "synthetic-rotated-cookie",
      ),
      secretKeyBaseFile: writeSecret(
        "launchd-rotated.key",
        "synthetic-rotated-key",
      ),
    });
    await withExecPath("/synthetic/home/.volta/bin/node", () => {
      assert.throws(
        () => launchd.installSlotService("blue", rotated),
        /Refuse a Volta-owned node executable/u,
      );
    });
    assert.deepEqual(readFileSync(plistPath), original);
  });
});

await test("systemd unit: carries no family-chat variable", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    systemd.installSlotService("green", slotOptions());
    const unit = readFileSync(unitFile(systemd.unitNames.green), "utf8");
    assert.doesNotMatch(unit, /FAMILY_CHAT/u);
  });
});

await test("systemd unit: carries every launchd slot variable with the same value, except the secrets", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    const launchd = await import("./launchd.mjs");
    const { paths } = await import("./deployment-support.mjs");
    const options = slotOptions();
    // The macOS adapter writes its real plist here, so the comparison reads the
    // allowlist the launchd path ships rather than a copy of it.
    launchd.installSlotService("green", options);
    systemd.installSlotService("green", options);
    const expected = launchdVariables(
      readFileSync(
        path.join(paths.launchAgents, "com.bnest.app.green.plist"),
        "utf8",
      ),
    );
    const actual = unitVariables(
      readFileSync(unitFile(systemd.unitNames.green), "utf8"),
    );
    const secrets = ["RELEASE_COOKIE", "SECRET_KEY_BASE"];
    for (const secret of secrets) {
      assert.ok(secret in expected, `launchd carries ${secret}`);
      assert.equal(secret in actual, false, `the unit omits ${secret}`);
    }
    for (const [key, value] of Object.entries(expected)) {
      if (secrets.includes(key)) {
        continue;
      }
      assert.ok(key in actual, `the systemd unit carries ${key}`);
      // Each adapter builds its own PATH; the PATH test above checks this one.
      if (key !== "PATH") {
        assert.equal(actual[key], value, `${key} has the launchd value`);
      }
    }
  });
});

await test("systemd unit: writes each production unit file at mode 600", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    systemd.installSlotService("blue", slotOptions());
    const unitPath = unitFile(systemd.unitNames.blue);
    assert.equal(permissionBits(statSync(unitPath).mode), ownerOnlyMode);
  });
});

await test("systemd unit: names the Caddy, blue, and green units for drop-ins", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const { unitNames } = await import("./systemd.mjs");
    assert.deepEqual(unitNames, {
      blue: "bnest-app-blue.service",
      caddy: "bnest-caddy.service",
      green: "bnest-app-green.service",
    });
  });
});

await test("systemd unit: writes the Caddy unit at mode 600 and reloads it through systemctl --user", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    systemd.installCaddyService();
    const unitPath = unitFile(systemd.unitNames.caddy);
    assert.equal(permissionBits(statSync(unitPath).mode), ownerOnlyMode);
    const unit = readFileSync(unitPath, "utf8");
    assert.match(unit, /^ExecStart=.* run --config .* --adapter caddyfile$/mu);
    assert.match(unit, /^Restart=always$/mu);
    assert.ok(unitSection(unit, "Service").includes("RestartSec=5"));
    assert.ok(unitSection(unit, "Unit").includes("StartLimitIntervalSec=0"));
    // The stub reports the unit active, so an existing Caddy is reloaded.
    assert.deepEqual(systemctlCalls(), [
      "--user daemon-reload",
      "--user is-active --quiet bnest-caddy.service",
      "--user reload bnest-caddy.service",
    ]);
  });
});

await test("systemd unit: starts a Caddy unit that is not active with enable --now", async () => {
  await withEnvironment(systemdEnvironment(), () =>
    withStubFlag(systemdInactive, async () => {
      const systemd = await import("./systemd.mjs");
      systemd.installCaddyService();
      assert.deepEqual(systemctlCalls(), [
        "--user daemon-reload",
        "--user is-active --quiet bnest-caddy.service",
        "--user reset-failed bnest-caddy.service",
        "--user enable --now bnest-caddy.service",
      ]);
    }),
  );
});
