#!/usr/bin/env node

/**
 * CI Poll Decision Script
 *
 * Deterministic decision engine for CI monitoring.
 * Takes ci_information JSON + state args, outputs a single JSON action line.
 *
 * Modules:
 *   ci-poll-decide-state.mjs     argument parsing, timeouts, change checks, no-progress count
 *   ci-poll-decide-classify.mjs  classify(): pure decision tree, returns { action, code, extra? }
 *   ci-poll-decide-output.mjs    buildOutput(): messages, delays, and counters for a decision
 *
 * Usage:
 *   node ci-poll-decide.mjs '<ci_info_json>' <poll_count> <verbosity> \
 *     [--wait-mode] [--prev-cipe-url <url>] [--expected-sha <sha>] \
 *     [--prev-status <status>] [--timeout <minutes>] [--new-cipe-timeout <minutes>] \
 *     [--elapsed-seconds <n>] [--env-rerun-count <n>] [--no-progress-count <n>] \
 *     [--prev-cipe-status <status>] [--prev-sh-status <status>] \
 *     [--prev-verification-status <status>] [--prev-failure-classification <status>]
 *
 * Note: --timeout and --new-cipe-timeout are accepted in MINUTES (matching the
 * skill's documented flags) and converted to seconds internally. --elapsed-seconds
 * is the wall-clock time since monitoring began, carried across attempts by the
 * orchestrator, and is the authoritative signal for the --timeout budget.
 */
import {
  nextNoProgressCount,
  readCiFields,
  readState,
} from "./ci-poll-decide-state.mjs";
import { classify } from "./ci-poll-decide-classify.mjs";
import { buildOutput } from "./ci-poll-decide-output.mjs";

// The command-line arguments start after the node binary and the script path.
const FIRST_ARGUMENT = 2;

const state = readState(process.argv.slice(FIRST_ARGUMENT));

// --- Parse CI info ---

/** @type {unknown} */
let ci;
try {
  ci = JSON.parse(String(state.ciInfoJson));
} catch {
  process.stdout.write(
    `${JSON.stringify({
      action: "done",
      code: "error",
      envRerunCount: state.envRerunCount,
      message: "Failed to parse ci_information JSON",
      noProgressCount: state.inputNoProgressCount + 1,
    })}\n`,
  );
  process.exit(0);
}

// --- Run ---

const base = { ...state, ...readCiFields(ci) };
const ctx = { ...base, noProgressCount: nextNoProgressCount(base) };

process.stdout.write(`${JSON.stringify(buildOutput(ctx, classify(ctx)))}\n`);
