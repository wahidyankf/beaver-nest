import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const SHA256_HEX_LENGTH = 64;

/** @param {string} fixture
 * @param {NodeJS.ProcessEnv} env
 */
function assertFixture(fixture, env) {
  assert.equal(env["GIT_WORK_TREE"], undefined);
  const discoveryEnv = { ...env };
  delete discoveryEnv["GIT_DIR"];
  const top = execFileSync("git", ["rev-parse", "--show-toplevel"], {
    cwd: fixture,
    encoding: "utf8",
    env: discoveryEnv,
  }).trim();
  assert.equal(realpathSync(top), realpathSync(fixture));
  const gitDir = execFileSync("git", ["rev-parse", "--absolute-git-dir"], {
    cwd: fixture,
    encoding: "utf8",
    env,
  }).trim();
  assert.equal(realpathSync(gitDir), realpathSync(path.join(fixture, ".git")));
}

await test("official Node Docker references obey the exact toolchain pin", () => {
  const fixture = mkdtempSync(path.join(os.tmpdir(), "toolchain-docker-"));
  const env = {
    GIT_CEILING_DIRECTORIES: path.dirname(fixture),
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_DIR: path.join(fixture, ".git"),
    PATH: process.env["PATH"],
  };
  try {
    mkdirSync(path.join(fixture, "scripts"));
    mkdirSync(path.join(fixture, "node_modules"));
    symlinkSync(
      realpathSync(path.join(root, "node_modules/js-yaml")),
      path.join(fixture, "node_modules/js-yaml"),
    );
    const inputs = [
      ".mise.toml",
      ".oxlintrc.json",
      "package.json",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "repo-config.yml",
      "tsconfig.json",
      "scripts/check-js-toolchain.mjs",
    ];
    for (const input of inputs) {
      copyFileSync(path.join(root, input), path.join(fixture, input));
    }
    const dockerfile = path.join(fixture, "Dockerfile");
    writeFileSync(dockerfile, "FROM debian:stable\n");
    execFileSync("git", ["init", "--quiet", "--template=", fixture], { env });
    assertFixture(fixture, env);
    execFileSync("git", ["add", "--", ...inputs, "Dockerfile"], {
      cwd: fixture,
      env,
    });
    const digest = `sha256:${"a".repeat(SHA256_HEX_LENGTH)}`;
    for (const image of [
      "registry-1.docker.io:443/library/node:24.23.0",
      "registry-1.docker.io:0443/library/node:24.23.0",
      "docker.io:443/node:latest",
      "index.docker.io:443/library/node:24.24",
      "node:24.24.0-slim-bookworm",
      "node:24.24.0-buster-slim",
      "node:24.24.0-alpine3.24.1",
      "docker.io/library/node:24.23.0-bookworm",
      "node",
      "node:latest",
      "node:24-alpine",
      "node:24.24.0-rc.1",
      "node:24.24.0-",
      "node:24.24.0-unknown",
      "node:24.24.0-alpine3.24-rc.1",
      "library/node:24.23.0",
      "docker.io/node:24.23.0",
      "index.docker.io/library/node:24.23.0",
      "registry-1.docker.io/library/node:24.23.0",
      "--platform=linux/arm64 docker.io/library/node:24.23.0 AS builder",
      "--platform=$BUILDPLATFORM \\\n  node:24.23.0",
      `node@${digest}`,
      "node:24.24.0@sha256:bad",
      `node:24.24.0@${digest}@${digest}`,
    ]) {
      writeFileSync(dockerfile, `FROM ${image}\n`);
      const run = spawnSync(
        process.execPath,
        ["scripts/check-js-toolchain.mjs"],
        { cwd: fixture, encoding: "utf8", env },
      );
      assert.equal(run.status, 1, image);
      assert.match(run.stderr, /rule 14/u);
    }
    for (const image of [
      "node:24.24.0",
      "node:24.24.0-alpine",
      "node:24.24.0-alpine3.24",
      "node:24.24.0-alpine3.25",
      "node:24.24.0-bookworm-slim",
      "node:24.24.0-trixie",
      "node:24.24.0-trixie-slim",
      "node:24.24.0-slim",
      "library/node:24.24.0",
      "docker.io/node:24.24.0",
      `docker.io/library/node:24.24.0-alpine3.24@${digest}`,
      `index.docker.io/library/node:24.24.0-bookworm@${digest}`,
      "registry-1.docker.io/library/node:24.24.0",
      `registry-1.docker.io:443/library/node:24.24.0-alpine3.24@${digest}`,
      "docker.io:443/node:24.24.0",
      "index.docker.io:443/library/node:24.24.0",
      "--platform=$BUILDPLATFORM docker.io/library/node:24.24.0",
      "--platform=linux/amd64 node:24.24.0 AS builder",
      "example.invalid/node:latest",
      "example.invalid:443/node:latest",
      "docker.io:5000/library/node:latest",
      "docker.io/example/node:latest",
      "node-builder:latest",
      "scratch",
    ]) {
      writeFileSync(dockerfile, `FROM ${image}\n`);
      const run = spawnSync(
        process.execPath,
        ["scripts/check-js-toolchain.mjs"],
        { cwd: fixture, encoding: "utf8", env },
      );
      assert.equal(run.status, 0, `${image}: ${run.stderr}`);
    }
    writeFileSync(
      dockerfile,
      "FROM node:24.24.0 AS node\nFROM node AS builder\n",
    );
    const stageRun = spawnSync(
      process.execPath,
      ["scripts/check-js-toolchain.mjs"],
      { cwd: fixture, encoding: "utf8", env },
    );
    assert.equal(stageRun.status, 0, stageRun.stderr);
    for (const command of [
      "RUN apt-get update && apt-get install -y nodejs",
      "RUN apt-get -y install nodejs",
      "RUN curl -fsSL https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz | tar -xJ",
      "RUN mise install node@24.24.0",
      "RUN volta install node@24.24.0",
      "RUN nvm install 24.24.0",
      "RUN env CI=1 apt-get install nodejs",
      "RUN command apt-get install nodejs",
      `RUN apt-get install -y \\\n    nodejs`,
    ]) {
      writeFileSync(dockerfile, `FROM debian:stable\n${command}\n`);
      const run = spawnSync(
        process.execPath,
        ["scripts/check-js-toolchain.mjs"],
        { cwd: fixture, encoding: "utf8", env },
      );
      assert.equal(run.status, 1, command);
      assert.match(run.stderr, /installs Node.js/u);
    }
    for (const command of [
      "RUN echo apt-get install nodejs",
      'RUN printf "apt-get install nodejs done"',
      'RUN echo "hello && apt-get install nodejs"',
      'RUN echo "curl https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz"',
      'RUN echo "mise install node@24.24.0"',
      'RUN echo "nvm install 24.24.0"',
      'RUN echo "volta install node@24.24.0"',
      "# RUN apt-get install nodejs",
      "RUN apt-get install -y curl",
      "RUN apt-get install -y nodejs-doc",
      "RUN curl https://nodejs.org/dist/v24.24.0/SHASUMS256.txt",
    ]) {
      writeFileSync(dockerfile, `FROM debian:stable\n${command}\n`);
      const run = spawnSync(
        process.execPath,
        ["scripts/check-js-toolchain.mjs"],
        { cwd: fixture, encoding: "utf8", env },
      );
      assert.equal(run.status, 0, `${command}: ${run.stderr}`);
    }
  } finally {
    rmSync(fixture, { force: true, recursive: true });
  }
});
