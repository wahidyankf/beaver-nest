import test, { beforeEach } from "node:test";

import { readRepoJson, worktreeRoot } from "./release-test-support-02.mjs";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  refusedWithoutDenial,
  fakeMixAndBwrap,
} from "./release-test-support-03.mjs";

import {
  runDeniedSuite,
  runGateOutput,
  printingChild,
} from "./release-test-support-04.mjs";

import { spawnSync } from "node:child_process";
import { systemdLog } from "./release-test-support-05.mjs";
// oxlint-disable-next-line import/max-dependencies -- the scenario composes several doubles, and one import per double keeps each seam visible
import { present } from "./release-test-values.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

// BN-CLI-27 (+BN-GATE-08): each Nx target runs the checks it names, in order.
// The reviewed behaviour-coverage row is now two targets: `test:behaviour:verify`, which runs the Elixir
// and Vitest binding checks that the row named, and `test:behaviour:coverage`, the static check.
// @scenario specs/apps/bnest/app-be/behaviours/development_commands.feature: Each Nx target runs the checks it names, in order
// oxlint-disable-next-line eslint/max-lines-per-function -- the table lists each target's expected commands and one loop checks them, so the table and the check stay together
test("development commands: each Nx target runs the checks it names, in order", () => {
  /** @type {Record<string, { command?: string, dependsOn?: string[], options?: { commands?: { command: string }[], parallel?: boolean } }>} */
  const targets = readRepoJson("apps/bnest-app/project.json").targets;
  /** @type {[string, string[], string[], boolean | undefined][]} */
  const cases = [
    [
      "lint",
      [
        "mix format --check-formatted",
        "mix credo --strict",
        "npm exec -- oxlint --deny correctness --deny suspicious --deny pedantic --deny perf --deny-warnings --report-unused-disable-directives assets/js",
        "npm exec -- oxlint -A all -D no-restricted-globals -D no-restricted-imports -D no-restricted-properties --deny-warnings assets/test/unit",
        "npm exec -- oxlint --deny correctness --deny suspicious --deny pedantic --deny perf --deny-warnings assets/test",
        "npm exec -- oxlint -c tools/oxlintrc.tools.json --deny-warnings --report-unused-disable-directives tools/*.mjs tools/*.mts",
        "cd ../.. && npm exec -- oxlint -c apps/bnest-app/tools/oxlintrc.tools.json --deny-warnings --report-unused-disable-directives scripts/*.mjs .agents/skills/monitor-ci/scripts/*.mjs apps/bnest-app-fe-e2e/tools/*.mts apps/bnest-app-be-e2e/tools/*.mts",
        "npm ci --prefix tools/lint --no-audit --no-fund",
        "tools/lint/node_modules/.bin/eslint --config tools/lint/eslint.config.mjs assets/js assets/test",
        "tools/lint/node_modules/.bin/tsc --project tools/lint/tsconfig.json --noEmit",
        "mix deps.unlock --check-unused",
        "mix hex.audit --check-unused-ignores",
        "node --test tools/hex-audit-waivers.test.mjs",
        "mix deps.audit",
      ],
      [],
      false,
    ],
    [
      "typecheck",
      [
        "MIX_ENV=test mix compile --warnings-as-errors --force",
        "MIX_ENV=test mix dialyzer --no-compile --format short",
        "npm exec -- tsc --project assets/tsconfig.json --noEmit",
        "npm exec -- tsc --project assets/tsconfig.service-worker.json --noEmit",
        "npm exec -- tsc --project tools/tsconfig.json --noEmit",
        "npm exec -- tsc --project ../../scripts/tsconfig.json --noEmit",
      ],
      [],
      false,
    ],
    ["format", ["mix format --check-formatted"], [], undefined],
    [
      "test:quick",
      [
        "npm exec -- nx run -p bnest-app -t typecheck",
        "npm exec -- nx run -p bnest-app -t lint",
        "npm exec -- nx run -p bnest-app -t test:unit",
        "npm exec -- nx run -p bnest-app -t test:behaviour:verify",
        "npm exec -- nx run -p bnest-app -t test:behaviour:coverage",
      ],
      [],
      false,
    ],
    [
      "test:integration",
      [
        "tools/test-integration-denied.sh",
        "npm exec -- vitest run --root assets --config vitest.integration.config.mts",
      ],
      ["test-data:cleanup"],
      false,
    ],
    [
      "test:live",
      [
        "BNEST_TEST_LAYER=integration MIX_ENV=test mix do compile --warnings-as-errors + test --warnings-as-errors --only ci-exempt --max-cases 1 test/integration/bnest_app/codex_chat/live_codex_test.exs",
      ],
      ["test-data:cleanup"],
      undefined,
    ],
    [
      "release:test",
      [
        'node --test --test-skip-pattern="development commands integration: start serves the app on its loopback port" tools/release-scenarios-*.test.mjs tools/continuity-contract.test.mjs tools/test-data-cleanup.test.mjs tools/test-data-cleanup-legacy.test.mjs',
        "node --check tools/deployment.mjs",
        "node --check tools/verify-liveview.mjs",
      ],
      [],
      false,
    ],
    [
      "test:behaviour:verify",
      [
        "MIX_ENV=test mix run --no-start test/behaviour/verify.exs",
        'npm exec -- vitest run test/behaviour/verify.ts --root assets --config vitest.config.mts --testNamePattern "binding coverage"',
      ],
      [],
      false,
    ],
  ];
  for (const [name, commands, dependsOn, parallel] of cases) {
    const target = present(targets[name]);
    const actual = (target.options?.commands ?? []).map(
      (entry) => entry.command,
    );
    assert.deepEqual(
      actual.length > 0 ? actual : [target.command],
      commands,
      `${name} runs its checks in order`,
    );
    assert.deepEqual(target.dependsOn ?? [], dependsOn, `${name} dependencies`);
    assert.equal(target.options?.parallel, parallel, `${name} parallelism`);
  }
});

// The integration suite's arguments and its bwrap denial live only in the
// script that runs them, so the script itself is read and pinned here.
test("integration suite: the denied runner pins its arguments and runs under bwrap", () => {
  const script = readFileSync(
    join(worktreeRoot, "apps/bnest-app/tools/test-integration-denied.sh"),
    "utf8",
  );
  const suiteArgs = /suite_args=\(\n([\s\S]*?)\n\)/u.exec(script);
  assert.ok(suiteArgs, "test-integration-denied.sh declares suite_args");
  assert.deepEqual((suiteArgs[1] ?? "").trim().split(/\s+/u), [
    "--warnings-as-errors",
    "--exclude",
    "integration-exempt",
    "--exclude",
    "ci-exempt",
    "--max-cases",
    "1",
    "test/integration",
  ]);
  const probe = [
    "if ! command -v bwrap >/dev/null 2>&1 ||",
    "  ! bwrap --unshare-net --bind / / --proc /proc --dev /dev true >/dev/null 2>&1; then",
    "  printf '%s\\n' 'DENIAL-UNAVAILABLE: bwrap is missing or cannot unshare the network.' \\",
    "    '  Install bubblewrap and allow unprivileged user namespaces, then rerun.' >&2",
    "  exit 1",
    "fi",
  ].join("\n");
  assert.ok(script.includes(probe), "the suite stops without a working bwrap");
  const denied = [
    "exec bwrap --unshare-net --bind / / --proc /proc --dev /dev \\",
    '  mix "do" compile --warnings-as-errors + test "${suite_args[@]}" "$@"',
  ].join("\n");
  assert.ok(script.includes(denied), "the suite runs with the network denied");
  assert.doesNotMatch(script, /NO-DENIAL|exec mix/u, "no run without denial");
});

test("integration suite: the denied runner refuses to run when bwrap is not on PATH", () => {
  const directory = mkdtempSync(join(tmpdir(), "bnest-denial-no-bwrap-"));
  try {
    refusedWithoutDenial(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("integration suite: the denied runner refuses to run when the bwrap probe is refused", () => {
  const directory = mkdtempSync(join(tmpdir(), "bnest-denial-probe-"));
  try {
    writeFileSync(join(directory, "bwrap"), "#!/bin/sh\nexit 1\n", {
      mode: 0o755,
    });
    refusedWithoutDenial(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("integration suite: the denied runner compiles outside the denial, then runs the suite inside it", () => {
  const directory = fakeMixAndBwrap(true);
  try {
    const { result, calls } = runDeniedSuite(directory);
    assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
    const compile = calls.findIndex((call) =>
      /^outside mix compile --warnings-as-errors MIX_ENV=test BNEST_TEST_LAYER=integration$/u.test(
        call,
      ),
    );
    const denied = calls.indexOf("denied");
    const firstInside = calls.findIndex((call) => call.startsWith("inside "));
    assert.notEqual(
      compile,
      -1,
      `mix compile must run outside bwrap with the test env, got: ${calls.join(" | ")}`,
    );
    assert.notEqual(denied, -1, "the denial must be entered before the suite");
    assert.ok(compile < denied, "the compile must run before the denial");
    assert.ok(
      calls.some((call) => /^inside mix .* test /u.test(call)),
      "the suite test call must run inside bwrap",
    );
    assert.ok(
      compile < firstInside,
      "the compile must run before the first call inside bwrap",
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("integration suite: the denied runner runs no mix call when bwrap is missing", () => {
  const directory = fakeMixAndBwrap(false);
  try {
    const { result, calls } = runDeniedSuite(directory);
    assert.notEqual(result.status, 0, result.stdout);
    assert.match(result.stderr, /DENIAL-UNAVAILABLE/u);
    assert.deepEqual(calls, [], "no mix call may run without denial");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

// The unit gate writes coverage under apps/bnest-app/assets. The release
// preflight and post-gate checks require an empty `git status --porcelain`,
// so that generated output must stay git-ignored.
test("release source: the unit coverage output is git-ignored", () => {
  const result = spawnSync(
    "git",
    [
      "check-ignore",
      "-q",
      "apps/bnest-app/assets/coverage/coverage-summary.json",
    ],
    { cwd: worktreeRoot, encoding: "utf8" },
  );
  assert.equal(result.status, 0, "vitest coverage output must be git-ignored");
});

test("gate output log: an unset GATE_OUTPUT_LOG passes output and exit status through unchanged", () => {
  const result = runGateOutput(printingChild(3));
  assert.equal(result.status, 3, result.stderr);
  assert.equal(result.stdout, "to stdout\n");
  assert.equal(result.stderr, "to stderr\n");
});

test("gate output log: an empty GATE_OUTPUT_LOG behaves as unset", () => {
  const result = runGateOutput(printingChild(0), "");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "to stdout\n");
  assert.equal(result.stderr, "to stderr\n");
});

test("gate output log: writes both streams to the file, still prints them, and creates a missing directory", () => {
  const directory = mkdtempSync(join(tmpdir(), "gate-output-"));
  try {
    const log = join(
      directory,
      "missing",
      "gate-output",
      "test-integration.log",
    );
    const result = runGateOutput(printingChild(0), log);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(log, "utf8"), "to stdout\nto stderr\n");
    assert.equal(result.stdout, "to stdout\nto stderr\n");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("gate output log: appends on a second run instead of replacing the first", () => {
  const directory = mkdtempSync(join(tmpdir(), "gate-output-"));
  try {
    const log = join(directory, "test-integration.log");
    runGateOutput(printingChild(0), log);
    runGateOutput(printingChild(0), log);
    assert.equal(
      readFileSync(log, "utf8"),
      "to stdout\nto stderr\nto stdout\nto stderr\n",
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
