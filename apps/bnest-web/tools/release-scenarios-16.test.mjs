import test, { beforeEach } from "node:test";

import {
  mkdtempSync,
  readFileSync,
  rmSync,
  existsSync,
  writeFileSync,
} from "node:fs";

import path from "node:path";

import { tmpdir } from "node:os";

import { runGateOutput, printingChild } from "./release-test-support-04.mjs";

import assert from "node:assert/strict";

import { systemdLog } from "./release-test-support-05.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

// The status the printing child exits with, and the wrapper's usage-error status.
const childStatus = 3;
const usageExitCode = 2;

await test("gate output log: returns the child's nonzero exit status and keeps its output", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "gate-output-"));
  try {
    const log = path.join(directory, "test-integration.log");
    const result = runGateOutput(printingChild(childStatus), log);
    assert.equal(result.status, childStatus, result.stderr);
    assert.equal(readFileSync(log, "utf8"), "to stdout\nto stderr\n");
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

await test("gate output log: no command exits 2 with a usage message and writes no log", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "gate-output-"));
  try {
    const log = path.join(directory, "gate-output", "test-integration.log");
    const result = runGateOutput([], log);
    assert.equal(result.status, usageExitCode, result.stderr);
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
    assert.equal(runGateOutput([]).status, usageExitCode);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});
