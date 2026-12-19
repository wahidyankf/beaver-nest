import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

const script = path.join(import.meta.dirname, "e2e-failure-summary.mjs");
const workspace = mkdtempSync(
  path.join(os.tmpdir(), "e2e-failure-summary-test-"),
);
after(() => rmSync(workspace, { force: true, recursive: true }));

// Assembled at run time so that no literal in this repository has the shape the logs screen refuses.
const leakShapedPath = ["", "home", "synthetic-account", "checkout"].join("/");
// The code point of the ESC character that starts an ANSI escape sequence.
const ESCAPE_CODE_POINT = 27;
const ESCAPE = String.fromCodePoint(ESCAPE_CODE_POINT);

/**
 * @param {string} status
 * @param {unknown[]} [errors]
 * @returns {{ projectName: string, results: { errors: unknown[], status: string }[] }}
 */
function testEntry(status, errors = []) {
  return { projectName: "chromium", results: [{ errors, status }] };
}

/**
 * @param {string} errorMessage
 * @returns {{ suites: unknown[], errors: unknown[], stats: Record<string, number> }}
 */
function summaryWith(errorMessage) {
  const describeBlock = {
    column: 8,
    line: 8,
    specs: [
      {
        column: 10,
        line: 10,
        tests: [testEntry("failed", [{ message: errorMessage }])],
        title: "Example #1",
      },
      {
        column: 10,
        line: 17,
        tests: [testEntry("passed")],
        title: "Example #2",
      },
    ],
    suites: [],
    title: "Sends a message",
  };
  const family = {
    column: 6,
    line: 4,
    specs: [],
    suites: [describeBlock],
    title: "Family chat",
  };
  const file = {
    column: 0,
    line: 0,
    specs: [],
    suites: [family],
    title: "chat.feature.spec.js",
  };
  return { errors: [], stats: { expected: 1, unexpected: 1 }, suites: [file] };
}

function multiLineMessage() {
  return [
    `${ESCAPE}[31mExpected: 200${ESCAPE}[39m`,
    "",
    "Received: 500",
    "Call log:",
    "  - waiting for the page",
    "  - this fourth line is not kept",
  ].join("\n");
}

/**
 * @param {string} summaryPath
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
function runScript(summaryPath) {
  return spawnSync(process.execPath, [script, summaryPath], {
    encoding: "utf8",
  });
}

// A test that failed its first attempt and passed on the retry: Playwright reports it as flaky, and failOnFlakyTests
// fails the run for it.
/**
 * @param {string} firstAttemptMessage
 * @param {{ status?: string }} [options]
 * @returns {{ suites: unknown[], errors: unknown[], stats: Record<string, number> }}
 */
function flakySummary(firstAttemptMessage, { status = "flaky" } = {}) {
  const spec = {
    column: 10,
    line: 21,
    tests: [
      {
        projectName: "tablet-chromium",
        results: [
          { errors: [{ message: firstAttemptMessage }], status: "failed" },
          { errors: [], status: "passed" },
        ],
        status,
      },
    ],
    title: "Reconnects after a drop",
  };
  const file = {
    column: 0,
    line: 0,
    specs: [],
    suites: [
      { column: 6, line: 4, specs: [spec], suites: [], title: "Family chat" },
    ],
    title: "chat.feature.spec.js",
  };
  return { errors: [], stats: { flaky: 1, unexpected: 0 }, suites: [file] };
}

/**
 * @param {string} name
 * @param {unknown} content
 * @returns {string}
 */
function writeFixture(name, content) {
  const file = path.join(workspace, name);
  writeFileSync(
    file,
    typeof content === "string" ? content : JSON.stringify(content),
  );
  return file;
}

const printsFailingTitles = () => {
  const message = multiLineMessage();
  const result = runScript(writeFixture("failing.json", summaryWith(message)));

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /^1 failing test in the Playwright summary\.$/mu);
  assert.match(
    result.stdout,
    /^Family chat > Sends a message > Example #1 \[chromium, failed\]$/mu,
  );
  assert.match(result.stdout, /^ {4}Expected: 200$/mu);
  assert.match(result.stdout, /^ {4}Call log:$/mu);
  assert.doesNotMatch(result.stdout, /this fourth line is not kept/u);
  assert.doesNotMatch(result.stdout, /Example #2/u);
  assert.equal(result.stdout.includes(ESCAPE), false);
};

const namesFlakyUnderOwnHeading = () => {
  const result = runScript(
    writeFixture("flaky.json", flakySummary(multiLineMessage())),
  );

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.match(
    result.stdout,
    /^0 failing tests in the Playwright summary\.$/mu,
  );
  assert.match(
    result.stdout,
    /^1 flaky test in the Playwright summary \(failed, then passed on the retry; the run still fails\)\.$/mu,
  );
  assert.match(
    result.stdout,
    /^Family chat > Reconnects after a drop \[tablet-chromium, flaky\]$/mu,
  );
  assert.match(result.stdout, /^ {4}Expected: 200$/mu);
  assert.doesNotMatch(result.stdout, /this fourth line is not kept/u);
  assert.equal(result.stdout.includes(ESCAPE), false);
};

const findsFlakyFromAttempts = () => {
  const result = runScript(
    writeFixture(
      "flaky-attempts.json",
      flakySummary("first attempt failed", { status: "expected" }),
    ),
  );

  assert.match(result.stdout, /^1 flaky test in the Playwright summary/mu);
  assert.match(result.stdout, /^ {4}first attempt failed$/mu);
};

const listsFailingAndFlakyApart = () => {
  const failing = summaryWith("boom");
  const result = runScript(writeFixture("failing-only.json", failing));
  assert.doesNotMatch(result.stdout, /flaky/u);

  const both = summaryWith("boom");
  both.suites.push(...flakySummary("flake").suites);
  const mixed = runScript(writeFixture("mixed.json", both));
  assert.match(mixed.stdout, /^1 failing test in the Playwright summary\.$/mu);
  assert.match(mixed.stdout, /^1 flaky test in the Playwright summary/mu);
  assert.ok(
    mixed.stdout.indexOf("Example #1 [chromium, failed]") <
      mixed.stdout.indexOf("Reconnects after a drop [tablet-chromium, flaky]"),
  );
};

const refusesLeakingFlakyText = () => {
  const result = runScript(
    writeFixture(
      "flaky-leaking.json",
      flakySummary(`Could not open ${leakShapedPath}/report.txt`),
    ),
  );

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr.includes(leakShapedPath), false);
};

const refusesLeakingSummary = () => {
  const message = `Could not open ${leakShapedPath}/report.txt`;
  const result = runScript(writeFixture("leaking.json", summaryWith(message)));

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /refused by the logs screen/u);
  assert.equal(result.stderr.includes(leakShapedPath), false);
};

const printsOneLineWithoutSummary = () => {
  const result = runScript(path.join(workspace, "absent-summary.json"));

  assert.equal(result.status, 0);
  assert.equal(
    result.stdout,
    "No Playwright summary was written for this run.\n",
  );
  assert.equal(result.stderr, "");
};

await describe("e2e-failure-summary", async () => {
  await it(
    "prints the failing titles and their first error lines, and exits 0",
    printsFailingTitles,
  );
  await it(
    "names a flaky test under its own heading when no test is failing",
    namesFlakyUnderOwnHeading,
  );
  await it(
    "finds a flaky test from its attempts when the test status is not flaky",
    findsFlakyFromAttempts,
  );
  await it(
    "lists a failing test and a flaky test apart, and prints no flaky heading without one",
    listsFailingAndFlakyApart,
  );
  await it(
    "refuses a flaky error text that carries a leak-shaped path: exit 1 and nothing on stdout",
    refusesLeakingFlakyText,
  );
  await it(
    "refuses a summary whose error text carries a leak-shaped path: exit 1 and nothing on stdout",
    refusesLeakingSummary,
  );
  await it(
    "prints one line and exits 0 when no summary was written",
    printsOneLineWithoutSummary,
  );
});
