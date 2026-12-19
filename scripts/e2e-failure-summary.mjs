#!/usr/bin/env node
// Prints the failing and the flaky tests of one Playwright run from its JSON summary, once the logs screen has cleared
// the text.
//
// Usage: node scripts/e2e-failure-summary.mjs <path-to-json-summary>
//
// A missing or unreadable summary prints one line and exits 0. A summary that the logs screen refuses prints nothing to
// stdout, one line to stderr, and exits 1. What is printed is the failing test titles, the flaky test titles (a test
// that failed, then passed on the retry, which failOnFlakyTests still counts as a failed run), the first error lines of
// each, and the run-level errors: no stack traces, attachments, test output, raw JSON, or paths.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * @typedef {{ message?: unknown }} ErrorLike
 * @typedef {{ status?: string, error?: ErrorLike, errors?: ErrorLike[] }} TestResult
 * @typedef {{ status?: string, projectName?: string, results?: TestResult[] }} TestCase
 * @typedef {{ title?: string, tests?: TestCase[] }} Spec
 * @typedef {{ title?: string, line?: number, specs?: Spec[], suites?: Suite[] }} Suite
 * @typedef {{ suites?: Suite[], errors?: ErrorLike[] }} Summary
 * @typedef {{ title: string, project: string, status?: string | undefined, lines: string[] }} Entry
 */

// The command-line arguments start after the node binary and the script path.
const FIRST_ARGUMENT = 2;
const MAX_TESTS = 200;
const MAX_MESSAGE_LINES = 3;
const MAX_LINE_LENGTH = 300;
const MAX_RUN_ERRORS = 20;
/** @type {Set<string | undefined>} */
const FAILING_STATUSES = new Set(["failed", "timedOut", "interrupted"]);
// The code point of the ESC character that starts an ANSI escape sequence.
const ESCAPE_CODE_POINT = 27;
const ESCAPE = String.fromCodePoint(ESCAPE_CODE_POINT);
const ANSI_SEQUENCE = new RegExp(`${ESCAPE}\\[[0-?]*[ -/]*[@-~]`, "gu");
const NO_SUMMARY_LINE = "No Playwright summary was written for this run.";
const REFUSED_LINE =
  "e2e-failure-summary: the summary was refused by the logs screen; nothing was printed to stdout.";
const BROKEN_LINE =
  "e2e-failure-summary: the summary could not be built; nothing was printed to stdout.";

const repoRoot = path.resolve(import.meta.dirname, "..");
const logsScreen = path.join(
  repoRoot,
  "scripts",
  "public-safety",
  "outbound-preflight.sh",
);

/**
 * Any JSON object is read as a summary; the readers below check each field they use.
 * @param {unknown} value
 * @returns {value is Summary}
 */
function isSummary(value) {
  return value !== null && typeof value === "object";
}

/**
 * @param {string} summaryPath
 * @returns {Summary | null}
 */
function readSummary(summaryPath) {
  try {
    /** @type {unknown} */
    const parsed = JSON.parse(readFileSync(summaryPath, "utf8"));
    return isSummary(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// A file suite carries its file name at line 0; a describe block has a line and contributes its title.
/**
 * @param {Suite[] | undefined} suites
 * @param {string[]} [parentTitles]
 * @returns {Generator<{ title: string, test: TestCase }>}
 * @yields {{ title: string, test: TestCase }} each test with its full title
 */
function* testsWithTitles(suites, parentTitles = []) {
  for (const suite of suites ?? []) {
    const titles =
      (suite.line ?? 0) > 0 && suite.title
        ? [...parentTitles, suite.title]
        : parentTitles;
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        yield { test, title: [...titles, spec.title].join(" > ") };
      }
    }
    yield* testsWithTitles(suite.suites, titles);
  }
}

/**
 * @param {ErrorLike | undefined} error
 * @returns {string[]}
 */
function messageLines(error) {
  const message = typeof error?.message === "string" ? error.message : "";
  return message
    .replaceAll(ANSI_SEQUENCE, "")
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .slice(0, MAX_MESSAGE_LINES)
    .map((line) => line.slice(0, MAX_LINE_LENGTH));
}

/**
 * @param {{ errors?: ErrorLike[], error?: ErrorLike }} result
 * @returns {ErrorLike[]}
 */
function resultErrors(result) {
  if (Array.isArray(result.errors)) {
    return result.errors;
  }
  return result.error ? [result.error] : [];
}

/**
 * @param {number} count
 * @param {string} noun
 * @returns {string}
 */
function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

// A flaky test failed an earlier attempt and passed the last one. Playwright marks it with the status "flaky"; the
// attempts are checked too, so a summary that leaves the test status out still names it.
/**
 * @param {TestCase} test
 * @returns {TestResult | undefined}
 */
function failedAttempt(test) {
  const results = Array.isArray(test.results) ? test.results : [];
  const last = results.at(-1);
  const passed = last !== undefined && !FAILING_STATUSES.has(last.status);
  return passed
    ? results.slice(0, -1).find((result) => FAILING_STATUSES.has(result.status))
    : undefined;
}

/**
 * @param {Summary} summary
 * @returns {{ failing: Entry[], flaky: Entry[] }}
 */
function classify(summary) {
  /** @type {Entry[]} */
  const failing = [];
  /** @type {Entry[]} */
  const flaky = [];
  for (const { title, test } of testsWithTitles(summary.suites)) {
    const last = Array.isArray(test.results) ? test.results.at(-1) : undefined;
    const entry = {
      project: test.projectName ?? "",
      title: title.replaceAll(/\s+/gu, " "),
    };
    if (last !== undefined && FAILING_STATUSES.has(last.status)) {
      failing.push({
        ...entry,
        lines: resultErrors(last).flatMap((failure) => messageLines(failure)),
        status: last.status,
      });
      continue;
    }
    const attempt = failedAttempt(test);
    if (test.status === "flaky" || attempt !== undefined) {
      flaky.push({
        ...entry,
        lines: resultErrors(attempt ?? {}).flatMap((failure) =>
          messageLines(failure),
        ),
        status: "flaky",
      });
    }
  }
  return { failing, flaky };
}

/**
 * @param {string[]} out
 * @param {Entry[]} tests
 * @param {string} noun
 */
function listTests(out, tests, noun) {
  for (const test of tests.slice(0, MAX_TESTS)) {
    out.push(`${test.title} [${test.project}, ${test.status}]`);
    for (const line of test.lines) {
      out.push(`    ${line}`);
    }
  }
  const omitted = tests.length - Math.min(tests.length, MAX_TESTS);
  if (omitted > 0) {
    out.push(
      `${plural(omitted, `more ${noun}`)} not listed; the list is capped at ${MAX_TESTS}.`,
    );
  }
}

/**
 * @param {Summary} summary
 * @returns {string}
 */
function buildText(summary) {
  const { failing, flaky } = classify(summary);

  const out = [
    `${plural(failing.length, "failing test")} in the Playwright summary.`,
  ];
  listTests(out, failing, "failing test");

  if (flaky.length > 0) {
    out.push(
      `${plural(flaky.length, "flaky test")} in the Playwright summary (failed, then passed on the retry; the run still fails).`,
    );
    listTests(out, flaky, "flaky test");
  }

  const runErrors = Array.isArray(summary.errors)
    ? summary.errors.slice(0, MAX_RUN_ERRORS)
    : [];
  if (runErrors.length > 0) {
    out.push("Run-level errors:");
    for (const error of runErrors) {
      for (const line of messageLines(error)) {
        out.push(`    ${line}`);
      }
    }
  }

  // The repository root is a machine-specific path on every runner, so it is named rather than printed.
  return `${out.join("\n").split(repoRoot).join("<repo-root>")}\n`;
}

/**
 * @param {string} text
 * @returns {boolean}
 */
function passesLogsScreen(text) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "e2e-failure-summary-"));
  try {
    const file = path.join(directory, "summary.txt");
    writeFileSync(file, text, { mode: 0o600 });
    const screen = spawnSync(
      "bash",
      [logsScreen, "--surface", "logs", "--file", file],
      { stdio: "ignore" },
    );
    return screen.status === 0;
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}

/**
 * @param {string[]} args
 * @returns {number}
 */
function main(args) {
  if (args.length !== 1) {
    process.stderr.write(
      "usage: node scripts/e2e-failure-summary.mjs <path-to-json-summary>\n",
    );
    return 1;
  }
  const summary = readSummary(path.resolve(String(args[0])));
  if (summary === null) {
    process.stdout.write(`${NO_SUMMARY_LINE}\n`);
    return 0;
  }
  const text = buildText(summary);
  if (!passesLogsScreen(text)) {
    process.stderr.write(`${REFUSED_LINE}\n`);
    return 1;
  }
  process.stdout.write(text);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(FIRST_ARGUMENT));
} catch {
  process.stderr.write(`${BROKEN_LINE}\n`);
  process.exitCode = 1;
}
