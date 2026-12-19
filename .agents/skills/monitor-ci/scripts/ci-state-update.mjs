#!/usr/bin/env node

/**
 * CI State Update Script
 *
 * Deterministic state management for CI monitor actions.
 * Three commands: gate, post-action, cycle-check.
 *
 * Usage:
 *   node ci-state-update.mjs gate --gate-type <local-fix|env-rerun> [counter args]
 *   node ci-state-update.mjs post-action --action <type> [--cipe-url <url>] [--commit-sha <sha>]
 *   node ci-state-update.mjs cycle-check --code <code> [--agent-triggered] [counter args]
 */

import process from "node:process";

// --- Arg parsing ---

// The command-line arguments start after the node binary and the script path.
const FIRST_ARGUMENT = 2;
// The default number of local fix attempts before the budget is exhausted.
const DEFAULT_LOCAL_VERIFY_ATTEMPTS = "3";
// The default number of fix cycles before the monitor stops.
const DEFAULT_MAX_CYCLES = "10";
// Environment reruns stop after this many attempts.
const ENV_RERUN_CAP = 2;
// The advisory warning starts this many cycles before the cap.
const APPROACHING_LIMIT_CYCLES = 2;

const args = process.argv.slice(FIRST_ARGUMENT);
const [command] = args;

/**
 * @param {string} name
 * @returns {boolean}
 */
function getFlag(name) {
  return args.includes(name);
}

/**
 * @param {string} name
 * @returns {string | null}
 */
function getArg(name) {
  const idx = args.indexOf(name);
  return idx !== -1 && idx + 1 < args.length ? (args[idx + 1] ?? null) : null;
}

/**
 * @param {unknown} result
 * @returns {void}
 */
function output(result) {
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

/**
 * The flag value, or the fallback when the flag is missing or empty, as `value || fallback` gives for a string.
 * @param {string} name
 * @param {string} fallback
 * @returns {string}
 */
function getArgOr(name, fallback) {
  const value = getArg(name);
  return value === null || value === "" ? fallback : value;
}

/**
 * @param {string} text
 * @returns {number}
 */
function parseCount(text) {
  // oxlint-disable-next-line unicorn/prefer-number-coercion -- parseInt keeps the leading digits of a counter; Number would reject a trailing suffix and change the count
  return Number.parseInt(text, 10);
}

// --- gate ---
// Check if an action is allowed and return incremented counter.
// Called before any local fix attempt or environment rerun.

function gate() {
  const gateType = getArg("--gate-type");

  if (gateType === "local-fix") {
    const count = parseCount(getArgOr("--local-verify-count", "0"));
    const max = parseCount(
      getArgOr("--local-verify-attempts", DEFAULT_LOCAL_VERIFY_ATTEMPTS),
    );
    if (count >= max) {
      return output({
        allowed: false,
        localVerifyCount: count,
        message: `Local fix budget exhausted (${count}/${max} attempts)`,
      });
    }
    return output({
      allowed: true,
      localVerifyCount: count + 1,
      message: null,
    });
  }

  if (gateType === "env-rerun") {
    const count = parseCount(getArgOr("--env-rerun-count", "0"));
    if (count >= ENV_RERUN_CAP) {
      return output({
        allowed: false,
        envRerunCount: count,
        message: `Environment issue persists after ${count} reruns. Manual investigation needed.`,
      });
    }
    return output({
      allowed: true,
      envRerunCount: count + 1,
      message: null,
    });
  }

  output({ allowed: false, message: `Unknown gate type: ${gateType}` });
}

// --- post-action ---
// Compute next state after an action is taken.
// Returns wait mode params and whether the action was agent-triggered.

function postAction() {
  const action = getArg("--action");
  const cipeUrl = getArg("--cipe-url");
  const commitSha = getArg("--commit-sha");

  // MCP-triggered or auto-applied: track by cipeUrl
  /** @type {(string | null)[]} */
  const cipeUrlActions = ["fix-auto-applying", "apply-mcp", "env-rerun"];
  // Local push: track by commitSha
  /** @type {(string | null)[]} */
  const commitShaActions = [
    "apply-local-push",
    "reject-fix-push",
    "local-fix-push",
    "auto-fix-push",
    "empty-commit-push",
  ];

  const trackByCipeUrl = cipeUrlActions.includes(action);
  const trackByCommitSha = commitShaActions.includes(action);

  if (!trackByCipeUrl && !trackByCommitSha) {
    return output({ error: `Unknown action: ${action}` });
  }

  // A fix-auto-applying action is self-healing's own, NOT the monitor's
  const agentTriggered = action !== "fix-auto-applying";

  output({
    agentTriggered,
    expectedCommitSha: trackByCommitSha ? commitSha : null,
    lastCipeUrl: trackByCipeUrl ? cipeUrl : null,
    pollCount: 0,
    waitMode: true,
  });
}

// --- cycle-check ---

/**
 * @param {number} cycleCount
 * @param {number} maxCycles
 * @param {boolean} limitReached
 * @param {boolean} approachingLimit
 * @returns {string | null}
 */
function cycleMessage(cycleCount, maxCycles, limitReached, approachingLimit) {
  if (limitReached) {
    return `Cycle limit reached (${cycleCount}/${maxCycles}). Stopping.`;
  }
  if (approachingLimit) {
    return `Approaching cycle limit (${cycleCount}/${maxCycles})`;
  }
  return null;
}
// Cycle classification + counter resets when a new "done" code is received.
// Called at the start of handling each actionable code.

function cycleCheck() {
  const status = getArg("--code");
  const wasAgentTriggered = getFlag("--agent-triggered");
  let cycleCount = parseCount(getArgOr("--cycle-count", "0"));
  const maxCycles = parseCount(getArgOr("--max-cycles", DEFAULT_MAX_CYCLES));
  let envRerunCount = parseCount(getArgOr("--env-rerun-count", "0"));

  // Cycle classification: if previous cycle was agent-triggered, count it
  if (wasAgentTriggered) {
    cycleCount++;
  }

  // Reset env_rerun_count on non-environment status
  if (status !== "environment_issue") {
    envRerunCount = 0;
  }

  // Cycle limit gates. limitReached is a terminal stop; approachingLimit is an
  // advisory warning emitted in the two cycles before the cap.
  const limitReached = cycleCount >= maxCycles;
  const approachingLimit = cycleCount >= maxCycles - APPROACHING_LIMIT_CYCLES;

  output({
    agentTriggered: false,
    approachingLimit,
    cycleCount,
    envRerunCount,
    limitReached,
    message: cycleMessage(
      cycleCount,
      maxCycles,
      limitReached,
      approachingLimit,
    ),
  });
}

// --- Dispatch ---

switch (command ?? "") {
  case "gate": {
    gate();
    break;
  }
  case "post-action": {
    postAction();
    break;
  }
  case "cycle-check": {
    cycleCheck();
    break;
  }
  default: {
    output({ error: `Unknown command: ${command}` });
  }
}
