import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const root = path.resolve(import.meta.dirname, "..");

await test("mise's pinned Node passes its bundled npm health check with isolated pnpm registry configuration", () => {
  const fixture = mkdtempSync(path.join(os.tmpdir(), "mise-node-health-"));
  try {
    const config = path.join(fixture, ".mise.toml");
    const checkedIn = readFileSync(path.join(root, ".mise.toml"), "utf8");
    const emptyGlobal = path.join(fixture, "empty-global.toml");
    const emptySystem = path.join(fixture, "empty-system.toml");
    const hostile = path.join(fixture, "hostile.npmrc");
    writeFileSync(config, checkedIn);
    writeFileSync(emptyGlobal, "");
    writeFileSync(emptySystem, "");
    writeFileSync(
      hostile,
      "registry=https://example.invalid/\n@health-probe:registry=https://example.invalid/\n",
    );

    // Reach the installed tools through the active Node's mise install tree. The probe must never acquire packages.
    const nodeBin = path.dirname(process.execPath);
    const installs = path.resolve(nodeBin, "../../..");
    assert.equal(path.basename(installs), "installs");
    const npm = path.join(nodeBin, "npm");
    const env = {
      HOME: fixture,
      MISE_AUTO_INSTALL: "false",
      MISE_CACHE_DIR: path.join(fixture, "mise-cache"),
      MISE_CEILING_PATHS: path.dirname(fixture),
      MISE_CONFIG_DIR: path.join(fixture, "mise-config"),
      MISE_DATA_DIR: path.dirname(installs),
      MISE_EXEC_AUTO_INSTALL: "false",
      MISE_GLOBAL_CONFIG_FILE: emptyGlobal,
      MISE_NOT_FOUND_AUTO_INSTALL: "false",
      MISE_NOT_FOUND_SYSTEM_FALLBACK: "false",
      MISE_OFFLINE: "true",
      MISE_STATE_DIR: path.join(fixture, "mise-state"),
      MISE_SYSTEM_CONFIG_FILE: emptySystem,
      NPM_CONFIG_GLOBALCONFIG: hostile,
      NPM_CONFIG_REGISTRY: "https://example.invalid/",
      NPM_CONFIG_UPDATE_NOTIFIER: "false",
      NPM_CONFIG_USERCONFIG: hostile,
      PATH: process.env["PATH"],
      XDG_CACHE_HOME: path.join(fixture, "cache"),
      XDG_CONFIG_HOME: path.join(fixture, "config"),
      XDG_STATE_HOME: path.join(fixture, "state"),
      npm_config_globalconfig: hostile,
      npm_config_registry: "https://example.invalid/",
      npm_config_userconfig: hostile,
    };

    /**
     * @param {string[]} args
     * @returns {import("node:child_process").SpawnSyncReturns<string>}
     */
    const run = (args) =>
      spawnSync("mise", ["exec", "--fresh-env", "--no-deps", "--", ...args], {
        cwd: fixture,
        encoding: "utf8",
        env,
      });

    const health = run([npm, "--version"]);
    assert.ok(
      !health.stderr.includes("double-loading config"),
      "mise must pass distinct npm configuration paths.",
    );
    assert.equal(
      health.status,
      0,
      "The bundled npm health check must succeed under the checked-in mise config.",
    );
    assert.match(health.stdout.trim(), /^\d+\.\d+\.\d+$/u);
    const registry = run(["pnpm", "config", "get", "registry"]);
    assert.equal(registry.status, 0);
    assert.equal(registry.stdout.trim(), "https://registry.npmjs.org/");
    const scoped = run(["pnpm", "config", "get", "@health-probe:registry"]);
    assert.equal(scoped.status, 0);
    assert.equal(scoped.stdout.trim(), "undefined");

    const duplicate = checkedIn.replace(
      'NPM_CONFIG_GLOBALCONFIG = "/dev/null/global-config"',
      'NPM_CONFIG_GLOBALCONFIG = "/dev/null"',
    );
    assert.notEqual(duplicate, checkedIn);
    writeFileSync(config, duplicate);
    const rejected = run([npm, "--version"]);
    assert.equal(rejected.status, 1);
    assert.match(
      rejected.stderr,
      /double-loading config "\/dev\/null" as "global", previously loaded as "user"/u,
    );
  } finally {
    rmSync(fixture, { force: true, recursive: true });
  }
});
