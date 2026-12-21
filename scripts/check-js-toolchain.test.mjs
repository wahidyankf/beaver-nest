import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  readFileSync,
  lstatSync,
  renameSync,
  unlinkSync,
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

await test("workflow, composite, and Docker commands obey toolchain rules", () => {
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
    const fixturePath = realpathSync(fixture);
    const gitPath = path.join(fixturePath, ".git");
    const rootIdentity = lstatSync(fixturePath);
    const gitIdentity = lstatSync(gitPath);
    /** @param {string[]} args */
    const guardedGit = (args) => {
      assert.equal(realpathSync(fixture), fixturePath);
      const currentRoot = lstatSync(fixturePath);
      const currentGit = lstatSync(gitPath);
      assert.ok(currentRoot.isDirectory() && currentGit.isDirectory());
      assert.equal(currentRoot.dev, rootIdentity.dev);
      assert.equal(currentRoot.ino, rootIdentity.ino);
      assert.equal(currentGit.dev, gitIdentity.dev);
      assert.equal(currentGit.ino, gitIdentity.ino);
      assertFixture(fixture, env);
      execFileSync("git", args, { cwd: fixture, env });
    };
    const other = mkdtempSync(path.join(os.tmpdir(), "toolchain-other-"));
    try {
      const otherEnv = { ...env, GIT_DIR: path.join(other, ".git") };
      execFileSync("git", ["init", "--quiet", "--template=", other], {
        env: otherEnv,
      });
      assert.throws(() => assertFixture(fixture, otherEnv));
      const otherIndex = execFileSync("git", ["ls-files", "--stage"], {
        cwd: other,
        env: otherEnv,
      });
      renameSync(gitPath, `${gitPath}.saved`);
      try {
        symlinkSync(path.join(other, ".git"), gitPath);
        assert.throws(() => guardedGit(["add", "-A"]));
        assert.deepEqual(
          execFileSync("git", ["ls-files", "--stage"], {
            cwd: other,
            env: otherEnv,
          }),
          otherIndex,
        );
      } finally {
        unlinkSync(gitPath);
        renameSync(`${gitPath}.saved`, gitPath);
      }
      renameSync(fixturePath, `${fixturePath}.saved`);
      try {
        mkdirSync(fixturePath);
        assert.throws(() => guardedGit(["add", "-A"]));
        assert.deepEqual(
          execFileSync("git", ["ls-files", "--stage"], {
            cwd: other,
            env: otherEnv,
          }),
          otherIndex,
        );
      } finally {
        rmSync(fixturePath, { recursive: true });
        renameSync(`${fixturePath}.saved`, fixturePath);
      }
    } finally {
      rmSync(other, { force: true, recursive: true });
    }
    assertFixture(fixture, env);

    const config = path.join(fixture, ".oxlintrc.json");
    const original = readFileSync(config, "utf8");
    for (const [letter, expected] of [
      ["a", 0],
      ["e", 0],
      ["f", 1],
    ]) {
      writeFileSync(config, `// (${letter}) regression fixture\n${original}`);
      const run = spawnSync(
        process.execPath,
        ["scripts/check-js-toolchain.mjs"],
        {
          cwd: fixture,
          encoding: "utf8",
          env,
        },
      );
      assert.equal(run.status, expected, run.stderr);
      if (letter === "f") {
        assert.match(run.stderr, /heading that is not one of the classes/u);
      }
    }
    writeFileSync(config, original);
    const action = path.join(fixture, ".github/actions/setup-node/action.yml");
    mkdirSync(path.dirname(action), { recursive: true });
    const actionOriginal =
      "runs:\n  using: composite\n  steps:\n    - run: pnpm install --frozen-lockfile\n      shell: bash\n";
    writeFileSync(action, actionOriginal);
    guardedGit(["add", ".github/actions/setup-node/action.yml"]);
    writeFileSync(
      action,
      actionOriginal.replace("pnpm install --frozen-lockfile", "pnpm install"),
    );
    let run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /installs without --frozen-lockfile/u);
    for (const command of [
      '"/tmp/dir space/pnpm" install',
      "/tmp/日本語//pnpm install",
      "$HOME/bin/pnpm install",
      "/usr/bin/sudo -n pnpm install",
      "/usr/bin/env -i npm ci",
      "/usr/bin/time -p pnpm install",
      "./bin/pnpm install",
      "/usr/bin/npm ci",
      '"/usr/bin/pnpm" install',
      "/usr/bin/sudo -n /usr/bin/env -i ./bin/pnpm install",
      "sudo npm ci",
      "sudo pnpm install",
      "time -- pnpm install",
      "time -p -- npm ci",
      "time -p -p pnpm install",
      "time pnpm install",
      "set -x; sudo npm install",
      "env -i npm ci",
      "env --ignore-environment pnpm install",
      "env -u NODE_ENV pnpm install",
      "sudo CI=1 -n pnpm install",
      "sudo CI=1 -- npm ci",
      "sudo -u NAME=VALUE -n pnpm install",
      "sudo -N pnpm install",
      "sudo --no-update npm ci",
      "sudo -Nnu root pnpm install",
      "sudo -Nnuroot npm ci",
      "sudo -h host pnpm install",
      "sudo --host=host npm ci",
      "sudo -i pnpm install",
      "sudo -s npm ci",
      "sudo --login pnpm install",
      "sudo --shell npm ci",
      "sudo -ni pnpm install",
      "sudo -nu root pnpm install",
      "sudo -nuroot npm ci",
      "sudo -A npm ci",
      "sudo -B pnpm install",
      "env --default-signal pnpm install",
      "env --ignore-signal=TERM npm ci",
      "env --block-signal pnpm install",
      "env --list-signal-handling npm ci",
      "env --env0-from source pnpm install",
      "env --quoting-style=literal npm ci",
      "env --ignore-env pnpm install",
      "env --un NODE_ENV npm ci",
      "env -a custom pnpm install",
      "env --argv0=custom npm ci",
      "env -f fixture.env pnpm install",
      "sudo --shel pnpm install",
      "sudo --no-updat npm ci",
      "command -pp npm ci",
      "command -pp pnpm install",
      "command -p npm ci",
    ]) {
      writeFileSync(
        action,
        actionOriginal.replace("pnpm install --frozen-lockfile", command),
      );
      run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
        cwd: fixture,
        encoding: "utf8",
        env,
      });
      assert.equal(run.status, 1, command);
      assert.match(run.stderr, /rule 4:/u);
    }
    writeFileSync(
      action,
      `description: "Run pnpm install"\n${actionOriginal.replace("pnpm install --frozen-lockfile", "sudo pnpm install --frozen-lockfile")}`,
    );
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 0, run.stderr);
    writeFileSync(action, `description: "Run pnpm install"\n${actionOriginal}`);
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 0, run.stderr);
    const workflow = path.join(fixture, ".github/workflows/fixture.yml");
    mkdirSync(path.dirname(workflow), { recursive: true });
    writeFileSync(
      workflow,
      "name: Test\non: push\nenv:\n  run: >-\n    pnpm\n    install\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ready\n",
    );
    guardedGit(["add", ".github/workflows/fixture.yml"]);
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 0, run.stderr);
    /** @param {string} body */
    const writeWorkflow = (body) => {
      const indented = body
        .split("\n")
        .map((line) => (line ? `    ${line}` : line))
        .join("\n");
      writeFileSync(
        workflow,
        `name: Test\non: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n${indented}`,
      );
    };
    const hippoRun =
      "./hippo run --class transactional --resource-tier standard --disk-path . --";
    for (const [command, expected] of [
      [`${hippoRun} pnpm install`, 1],
      [`${hippoRun} npm ci`, 1],
      [`${hippoRun} yarn install`, 1],
      [`${hippoRun} pnpm install --frozen-lockfile --no-frozen-lockfile`, 1],
      [`${hippoRun} pnpm install --frozen-lockfile`, 0],
      [`${hippoRun} pnpm --filter=test install --frozen-lockfile`, 0],
      [`sudo -n ${hippoRun} env CI=1 /usr/bin/pnpm install`, 1],
      [`${hippoRun} /usr/bin/time -p npm ci`, 1],
      [`${hippoRun} echo pnpm install`, 0],
      [`echo "${hippoRun} npm ci"`, 0],
      [`${hippoRun} CI=1 pnpm install`, 0],
      [`CI=1 ${hippoRun} pnpm install`, 1],
      ["hippo run -- pnpm install", 1],
      ['"/tmp/dir space/hippo" run -- npm ci', 1],
      ["./hippo --color never --output=json run -- pnpm install", 1],
      ["./hippo --color=never --output json run -- pnpm install", 1],
      [
        "./hippo run --tag checkout=worktree --tag scope=tests -- pnpm install",
        1,
      ],
      ["./hippo run --label 'pnpm install' -- echo ready", 0],
      ["./hippo run --label='npm ci' -- echo ready", 0],
      ["./hippo run --label= -- pnpm install", 1],
      ["./hippo run --label -- pnpm install", 0],
      ["./hippo run --class -- pnpm install", 0],
      ["./hippo run --label 'run -- pnpm install'", 0],
      ["./hippo run --label 'npm ci' pnpm install", 0],
      ["./hippo run --hel -- pnpm install", 0],
      ["./hippo run --lease -- pnpm install", 0],
      ["./hippo run --unknown=flag -- pnpm install", 0],
      ["./hippo run --unknown flag -- pnpm install", 0],
      ["./hippo run -h -- pnpm install", 0],
      ["./hippo run --help -- pnpm install", 0],
      ["./hippo run --help=true -- pnpm install", 0],
      ["./hippo --help run -- pnpm install", 0],
      ["./hippo help run -- pnpm install", 0],
      ["./hippo status -- pnpm install", 0],
      ["./hippo run --help=false -- pnpm install", 1],
      ["./hippo run -h=false -- pnpm install", 1],
      ["./hippo run -- pnpm install --help --frozen-lockfile", 0],
      ["./hippo run --color never pnpm install --", 0],
      ["./hippo run --", 0],
      ["./hippo --class transactional run -- pnpm install", 1],
      ["./hippo --class=transactional run -- pnpm install", 1],
    ]) {
      writeWorkflow(`steps:\n  - run: |\n      ${command}\n`);
      run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
        cwd: fixture,
        encoding: "utf8",
        env,
      });
      assert.equal(run.status, expected, `${command}: ${run.stderr}`);
      if (expected === 1) {
        assert.match(run.stderr, /rule 4:/u);
      }
    }
    const hippoFlags = {
      class: "transactional",
      color: "never",
      "concurrency-env": "JOBS",
      config: "hippo.json",
      cwd: ".",
      "disk-path": ".",
      label: "install",
      "lease-max": "9000",
      "lease-min": "8000",
      "lease-owner": "fixture",
      "lease-port": "8080",
      output: "text",
      profile: "balanced",
      "reserve-cpu": "1",
      "reserve-memory-mib": "2048",
      "resource-tier": "standard",
      source: "fixture",
      tag: "checkout=worktree",
      "wait-for-admission": "30s",
    };
    for (const [flag, value] of Object.entries(hippoFlags)) {
      for (const separator of [" ", "="]) {
        const command = `./hippo run --${flag}${separator}${value} -- pnpm install`;
        writeWorkflow(`steps:\n  - run: |\n      ${command}\n`);
        run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
          cwd: fixture,
          encoding: "utf8",
          env,
        });
        assert.equal(run.status, 1, command);
        assert.match(run.stderr, /rule 4:/u);
        writeWorkflow(
          `steps:\n  - run: |\n      ${command} --frozen-lockfile\n`,
        );
        run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
          cwd: fixture,
          encoding: "utf8",
          env,
        });
        assert.equal(run.status, 0, `${command}: ${run.stderr}`);
      }
    }
    writeWorkflow(
      "steps:\n  - run: |\n      ./hippo run --class transactional \\\n        --resource-tier standard --disk-path . -- pnpm install\n",
    );
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /rule 4:/u);
    writeWorkflow(
      "steps:\n  - run: >-\n      ./hippo run --class transactional\n      --resource-tier standard --disk-path . -- pnpm install --frozen-lockfile\n",
    );
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 0, run.stderr);
    writeFileSync(
      action,
      actionOriginal.replace(
        "pnpm install --frozen-lockfile",
        `${hippoRun} npm ci`,
      ),
    );
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 1, run.stderr);
    assert.match(
      run.stderr,
      /rule 4: \.github\/actions\/setup-node\/action.yml runs npm or yarn/u,
    );
    writeFileSync(
      action,
      actionOriginal.replace(
        "pnpm install --frozen-lockfile",
        `${hippoRun} pnpm install --frozen-lockfile`,
      ),
    );
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 0, run.stderr);
    writeFileSync(action, actionOriginal);
    writeWorkflow(
      "env:\n  node-version: harmless\nsteps:\n  - run: echo ready\n",
    );
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 0, run.stderr);
    writeWorkflow(
      "steps:\n  - uses: actions/setup-node@v4\n    with:\n      node-version: 24\n",
    );
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /rule 6/u);
    writeWorkflow("uses: example/reusable.yml\nwith:\n  node-version: 24\n");
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /rule 6/u);
    writeWorkflow(
      "steps:\n  - run: |\n      # pnpm install\n      pnpm install --frozen-lockfile\n    name: pnpm install\n",
    );
    guardedGit(["add", ".github/workflows/fixture.yml"]);
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 0, run.stderr);
    for (const command of ['"npm ci"', '"pnpm install"']) {
      writeWorkflow(`steps:\n  - run: ${command}\n`);
      run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
        cwd: fixture,
        encoding: "utf8",
        env,
      });
      assert.equal(run.status, 1, command);
    }
    for (const command of [
      '"/tmp/dir space/pnpm" install',
      "/tmp/日本語//pnpm install",
      "$HOME/bin/pnpm install",
      "/usr/bin/sudo -n pnpm install",
      "/usr/bin/env -i npm ci",
      "/usr/bin/time -p pnpm install",
      "/usr/bin/npm ci",
      '"/usr/bin/pnpm" install',
      "./bin/pnpm install",
      "/usr/bin/sudo -n /usr/bin/env -i ./bin/pnpm install",
      "pnpm install --frozen-lockfile --no-frozen-lockfile",
      "pnpm i --no-frozen-lockfile",
      "pnpm --dir . install --no-frozen-lockfile",
      "pnpm -C . install --no-frozen-lockfile",
      "pnpm --filter test install --no-frozen-lockfile",
      "pnpm --dir=. install --no-frozen-lockfile",
      "pnpm --filter=test install --no-frozen-lockfile",
      "pnpm -C. install --no-frozen-lockfile",
      "env -i npm ci",
      "env --ignore-environment pnpm install",
      "env -u NODE_ENV pnpm install",
      "env --unset=NODE_ENV pnpm install",
      "env -uNODE_ENV pnpm install",
      "env -i -- pnpm install",
      "env -i CI=1 pnpm install",
      "env -C . pnpm install",
      "sudo CI=1 -n pnpm install",
      "sudo CI=1 -- npm ci",
      "sudo -u NAME=VALUE -n pnpm install",
      "sudo -N pnpm install",
      "sudo --no-update npm ci",
      "sudo -Nnu root pnpm install",
      "sudo -Nnuroot npm ci",
      "sudo -h host pnpm install",
      "sudo --host=host npm ci",
      "sudo -i pnpm install",
      "sudo -s npm ci",
      "sudo --login pnpm install",
      "sudo --shell npm ci",
      "sudo -ni pnpm install",
      "sudo -nu root pnpm install",
      "sudo -nuroot npm ci",
      "sudo -A npm ci",
      "sudo -B pnpm install",
      "sudo --askpass npm ci",
      "sudo --bell pnpm install",
      "env --default-signal pnpm install",
      "env --ignore-signal=TERM npm ci",
      "env --block-signal pnpm install",
      "env --list-signal-handling npm ci",
      "env --env0-from source pnpm install",
      "env --quoting-style=literal npm ci",
      "env --ignore-env pnpm install",
      "env --un NODE_ENV npm ci",
      "env -a custom pnpm install",
      "env --argv0=custom npm ci",
      "env -f fixture.env pnpm install",
      "sudo --shel pnpm install",
      "sudo --no-updat npm ci",
      "command -pp npm ci",
      "command -pp pnpm install",
      "command -p npm ci",
      "command -p -- pnpm install",
      "command -p env -i sudo -B pnpm install",
      '"/tmp/dir space/pnpm" install',
      "/tmp/日本語//pnpm install",
      "$HOME/bin/pnpm install",
      "/usr/bin/sudo -n pnpm install",
      "/usr/bin/env -i npm ci",
      "/usr/bin/time -p pnpm install",
      "./bin/pnpm install",
      "/usr/bin/npm ci",
      '"/usr/bin/pnpm" install',
      "/usr/bin/sudo -n /usr/bin/env -i ./bin/pnpm install",
      "sudo npm ci",
      "sudo pnpm install",
      "time -- pnpm install",
      "time -p -- npm ci",
      "time -p -p pnpm install",
      "time pnpm install",
      "set -x; sudo npm install",
      "sudo -n pnpm i",
      "sudo -u root npm ci",
      "sudo --user=root pnpm install --no-frozen-lockfile",
      "sudo -- pnpm install",
      "time -p pnpm install",
      "sudo env CI=1 time -p pnpm install",
      "sudo 'pnpm' 'install'",
      "sudo pnpm install --frozen-lockfile --no-frozen-lockfile",
      "sudo yarn install",
      "sudo pnpm install # --frozen-lockfile",
      "pnpm install --frozen-lockfile && sudo pnpm install",
      "command pnpm install",
      "if pnpm install; then true; fi",
      "CI=1 pnpm install",
      "env CI=1 pnpm install",
      "pnpm install --frozen-lockfile=false",
      "pnpm install # --frozen-lockfile",
      "pnpm install --frozen-lockfile && pnpm install",
    ]) {
      writeWorkflow(`steps:\n  - run: |\n      ${command}\n`);
      run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
        cwd: fixture,
        encoding: "utf8",
        env,
      });
      assert.equal(run.status, 1, command);
    }
    writeWorkflow(
      "steps:\n  - run: |\n      pnpm install \\\n        --frozen-lockfile\n",
    );
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 0, run.stderr);
    writeWorkflow(
      "steps:\n  - run: |\n      sudo pnpm install \\\n        --frozen-lockfile\n",
    );
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 0, run.stderr);
    for (const command of [
      "/usr/bin/sudo -n ./bin/pnpm install --frozen-lockfile",
      "/usr/bin/sudo -l npm ci",
      "/usr/bin/echo npm ci",
      "/usr/bin/notnpm ci",
      "X=/tmp/env echo npm ci",
      "./if npm ci",
      "/tmp/pnpm/ install",
      "VAR=/usr/bin/npm echo ci",
      "pnpm install --no-frozen-lockfile --frozen-lockfile",
      "pnpm --dir=. install --frozen-lockfile",
      "pnpm --filter=test install --frozen-lockfile",
      "pnpm -C. install --frozen-lockfile",
      "env -i pnpm install --frozen-lockfile",
      "env -u NODE_ENV pnpm install --frozen-lockfile",
      "env -u npm ci",
      "env --unset=npm ci",
      "env -i echo npm ci",
      "sudo -Nnu root pnpm install --frozen-lockfile",
      "sudo -h host echo npm ci",
      "sudo -h",
      "sudo -ni pnpm install --frozen-lockfile",
      "sudo -nu root pnpm install --frozen-lockfile",
      "sudo -nuroot echo npm ci",
      "sudo -nl npm ci",
      "sudo --version npm ci",
      "sudo -A pnpm install --frozen-lockfile",
      "sudo -B pnpm install --frozen-lockfile",
      "command -p pnpm install --frozen-lockfile",
      "env --de pnpm install",
      "env --ig pnpm install",
      "env --help pnpm install",
      "command -v npm install",
      "command -pv npm install",
      'echo "env -i npm ci"',
      'echo "sudo -A npm ci"',
      'echo "command -p npm ci"',
      "sudo pnpm install --frozen-lockfile",
      "time -p pnpm install --frozen-lockfile",
      "sudo env CI=1 pnpm --filter=test install '--frozen-lockfile'",
      "sudo -u root pnpm install --frozen-lockfile",
      "sudo -u npm ci",
      "sudo -l npm install",
      "sudo echo npm install",
      'echo "sudo npm install"',
      'echo "time pnpm install"',
      "time echo pnpm install",
      'echo "hello && sudo pnpm install"',
      "command pnpm install --frozen-lockfile",
      "if pnpm install --frozen-lockfile; then true; fi",
      "CI=1 pnpm install --frozen-lockfile",
      "env CI=1 pnpm install '--frozen-lockfile'",
      'echo "hello && pnpm install"',
    ]) {
      writeWorkflow(`steps:\n  - run: |\n      ${command}\n`);
      run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
        cwd: fixture,
        encoding: "utf8",
        env,
      });
      assert.equal(run.status, 0, `${command}: ${run.stderr}`);
    }
    for (const [command, expected] of [
      ["pnpm\n      install", 1],
      ["pnpm\n      install --frozen-lockfile", 0],
    ]) {
      writeWorkflow(`steps:\n  - run: >\n      ${command}\n`);
      run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
        cwd: fixture,
        encoding: "utf8",
        env,
      });
      assert.equal(run.status, expected, String(command));
    }
    writeWorkflow(
      "steps:\n  - run: >\n      echo done\n  - run: pnpm install\n",
    );
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 1, "next step remains independently checked");
    for (const separator of ["\n\n      ", "\n        "]) {
      for (const [suffix, expected] of [
        ["", 1],
        [" --frozen-lockfile", 0],
      ]) {
        writeWorkflow(
          `steps:\n  - run: >\n      echo ready${separator}pnpm install${suffix}\n`,
        );
        run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
          cwd: fixture,
          encoding: "utf8",
          env,
        });
        assert.equal(run.status, expected, `${separator} ${suffix}`);
      }
    }
    writeWorkflow("steps: [broken\n");
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /invalid YAML/u);
    writeWorkflow(
      "steps: &loop\n  - run: pnpm install --frozen-lockfile\n  - *loop\n",
    );
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 0, run.stderr);
    writeWorkflow("steps:\n  - run: pnpm install --frozen-lockfile\n");
    writeFileSync(action, actionOriginal);
    writeFileSync(dockerfile, "FROM debian:stable\n");
    guardedGit(["add", "Dockerfile"]);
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
      run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
        cwd: fixture,
        encoding: "utf8",
        env,
      });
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
      run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
        cwd: fixture,
        encoding: "utf8",
        env,
      });
      assert.equal(run.status, 0, `${image}: ${run.stderr}`);
    }
    writeFileSync(
      dockerfile,
      "FROM node:24.24.0 AS node\nFROM node AS builder\n",
    );
    run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
      cwd: fixture,
      encoding: "utf8",
      env,
    });
    assert.equal(run.status, 0, run.stderr);
    for (const command of [
      "RUN apt-get update && apt-get install -y nodejs",
      "RUN apt-get -y install nodejs",
      "RUN curl -fsSL https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz | tar -xJ",
      "RUN mise install node@24.24.0",
      "RUN volta install node@24.24.0",
      'RUN "/tmp/dir space/apt-get" install -y nodejs',
      "RUN /tmp/日本語//apt-get install -y nodejs",
      "RUN /usr/bin/sudo -n apt-get install -y nodejs",
      "RUN /usr/bin/env -i apt-get install -y nodejs",
      "RUN /usr/bin/time -p /usr/bin/apt-get install -y nodejs",
      "RUN ./bin/curl https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz",
      "RUN nvm install 24.24.0",
      "RUN env CI=1 apt-get install nodejs",
      "RUN command apt-get install nodejs",
      "RUN sudo CI=1 -n apt-get install -y nodejs",
      "RUN sudo CI=1 -- apt-get install -y nodejs",
      "RUN env --default-signal apt-get install -y nodejs",
      "RUN env --env0-from source apt-get install -y nodejs",
      "RUN env --ignore-env apt-get install -y nodejs",
      "RUN env -a synthetic apt-get install -y nodejs",
      "RUN command -pp apt-get install -y nodejs",
      "RUN time -- apt-get install -y nodejs",
      "RUN time -p -p apt-get install -y nodejs",
      "RUN env -i apt-get install -y nodejs",
      "RUN env --ignore-environment apt-get install -y nodejs",
      "RUN env -u NODE_ENV apt-get install -y nodejs",
      "RUN env --unset=NODE_ENV apt-get install -y nodejs",
      "RUN sudo -i apt-get install nodejs",
      "RUN sudo -nu root apt-get install nodejs",
      "RUN sudo --shell apt-get install nodejs",
      "RUN sudo -A apt-get install -y nodejs",
      "RUN sudo -B apt-get install -y nodejs",
      "RUN command -p apt-get install -y nodejs",
      "RUN sudo apt-get install -y nodejs",
      "RUN time -p apt-get install -y nodejs",
      `RUN apt-get install -y \\\n    nodejs`,
    ]) {
      writeFileSync(dockerfile, `FROM debian:stable\n${command}\n`);
      run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
        cwd: fixture,
        encoding: "utf8",
        env,
      });
      assert.equal(run.status, 1, command);
      assert.match(run.stderr, /installs Node.js/u);
    }
    for (const command of [
      "RUN /usr/bin/echo apt-get install nodejs",
      "RUN /usr/bin/sudo -l apt-get install nodejs",
      "RUN /usr/bin/notapt-get install nodejs",
      "RUN VAR=/usr/bin/apt-get echo install nodejs",
      "RUN echo apt-get install nodejs",
      "RUN sudo CI=1 -n echo apt-get install nodejs",
      "RUN env --help apt-get install nodejs",
      "RUN command -pp echo apt-get install nodejs",
      "RUN env -i echo apt-get install nodejs",
      "RUN command -v apt-get install nodejs",
      'RUN echo "sudo -A apt-get install nodejs"',
      "RUN sudo echo apt-get install nodejs",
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
      run = spawnSync(process.execPath, ["scripts/check-js-toolchain.mjs"], {
        cwd: fixture,
        encoding: "utf8",
        env,
      });
      assert.equal(run.status, 0, `${command}: ${run.stderr}`);
    }
  } finally {
    rmSync(fixture, { force: true, recursive: true });
  }
});
