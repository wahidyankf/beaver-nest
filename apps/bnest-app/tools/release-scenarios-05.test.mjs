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
} from "./release-test-support-06.mjs";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import {
  systemdUnknown,
  systemdInactive,
  systemdLog,
} from "./release-test-support-05.mjs";
import { dirname, join } from "node:path";
import { asText } from "./release-test-values.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

test("accepts only a bare HTTPS production origin", () => {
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
  ])
    assert.throws(() => normalizeProductionOrigin(value), /HTTPS origin/u);
});

test("systemd unit: writes the slot unit with restart-always and the plist's open-file limits", async () => {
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

test("systemd unit: still restarts a slot when reset-failed reports the unit unknown", async () => {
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

test("systemd unit: holds no secret value and reads the secrets from a mode 600 EnvironmentFile", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    systemd.installSlotService("blue", slotOptions());
    const unit = readFileSync(unitFile(systemd.unitNames.blue), "utf8");
    for (const value of Object.values(syntheticSecrets))
      assert.equal(unit.includes(value), false);
    assert.match(unit, /^EnvironmentFile=/mu);
    const environmentFileMatch = unit.match(/^EnvironmentFile=(.+)$/mu);
    const environmentFile = asText(environmentFileMatch?.[1]).replace(
      /^"(.*)"$/u,
      "$1",
    );
    const contents = readFileSync(environmentFile, "utf8");
    assert.match(contents, /RELEASE_COOKIE=/u);
    assert.ok(contents.includes(syntheticSecrets.cookie));
    assert.equal(statSync(environmentFile).mode & 0o777, 0o600);
  });
});

test("systemd unit: puts a PATH that names node's directory in the unit", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    systemd.installSlotService("blue", slotOptions());
    const unit = readFileSync(unitFile(systemd.unitNames.blue), "utf8");
    const pathLine = unit.match(/^Environment="PATH=(.*)"$/mu);
    assert.ok(pathLine, "the unit carries an Environment PATH line");
    assert.ok(
      (pathLine[1] ?? "").split(":").includes(dirname(process.execPath)),
      "the PATH names the directory of the node that runs the tool",
    );
  });
});

test("systemd unit: carries no family-chat variable", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    systemd.installSlotService("green", slotOptions());
    const unit = readFileSync(unitFile(systemd.unitNames.green), "utf8");
    assert.doesNotMatch(unit, /FAMILY_CHAT/u);
  });
});

test("systemd unit: carries every launchd slot variable with the same value, except the secrets", async () => {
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
        join(paths.launchAgents, "com.bnest.app.green.plist"),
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
      if (secrets.includes(key)) continue;
      assert.ok(key in actual, `the systemd unit carries ${key}`);
      // Each adapter builds its own PATH; the PATH test above checks this one.
      if (key !== "PATH")
        assert.equal(actual[key], value, `${key} has the launchd value`);
    }
  });
});

test("systemd unit: writes each production unit file at mode 600", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    systemd.installSlotService("blue", slotOptions());
    const unitPath = unitFile(systemd.unitNames.blue);
    assert.equal(statSync(unitPath).mode & 0o777, 0o600);
  });
});

test("systemd unit: names the Caddy, blue, and green units for drop-ins", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const { unitNames } = await import("./systemd.mjs");
    assert.deepEqual(unitNames, {
      caddy: "bnest-caddy.service",
      blue: "bnest-app-blue.service",
      green: "bnest-app-green.service",
    });
  });
});

test("systemd unit: writes the Caddy unit at mode 600 and reloads it through systemctl --user", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const systemd = await import("./systemd.mjs");
    systemd.installCaddyService();
    const unitPath = unitFile(systemd.unitNames.caddy);
    assert.equal(statSync(unitPath).mode & 0o777, 0o600);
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

test("systemd unit: starts a Caddy unit that is not active with enable --now", async () => {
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
