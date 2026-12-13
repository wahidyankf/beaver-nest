import test, { beforeEach } from "node:test";

import {
  mkdtempSync,
  readFileSync,
  rmSync,
  existsSync,
  writeFileSync,
} from "node:fs";

import { join } from "node:path";

import { tmpdir } from "node:os";

import { runGateOutput, printingChild } from "./release-test-support-04.mjs";

import assert from "node:assert/strict";

import { systemdLog } from "./release-test-support-05.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

test("gate output log: returns the child's nonzero exit status and keeps its output", () => {
  const directory = mkdtempSync(join(tmpdir(), "gate-output-"));
  try {
    const log = join(directory, "test-integration.log");
    const result = runGateOutput(printingChild(3), log);
    assert.equal(result.status, 3, result.stderr);
    assert.equal(readFileSync(log, "utf8"), "to stdout\nto stderr\n");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("gate output log: no command exits 2 with a usage message and writes no log", () => {
  const directory = mkdtempSync(join(tmpdir(), "gate-output-"));
  try {
    const log = join(directory, "gate-output", "test-integration.log");
    const result = runGateOutput([], log);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /no command given/u);
    assert.match(
      result.stderr,
      /Usage: scripts\/log-gate-output\.sh <command>/u,
    );
    assert.equal(
      existsSync(log),
      false,
      "no log may be created without a command",
    );
    assert.equal(runGateOutput([]).status, 2);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
