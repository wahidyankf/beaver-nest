// Message templates and the JSON result shape for each decision.
import { backoff, WAIT_POLL_SECONDS } from "./ci-poll-decide-state.mjs";

/** @typedef {import("./ci-poll-decide-state.mjs").Ctx} Ctx */
/** @typedef {import("./ci-poll-decide-state.mjs").Decision} Decision */
/** @typedef {import("./ci-poll-decide-state.mjs").DecisionExtra} DecisionExtra */
/** @typedef {(extra?: DecisionExtra) => string} MessageFn */

/**
 * The JSON result line for one decision.
 * @typedef {object} Output
 * @property {string} action
 * @property {string} code
 * @property {number} envRerunCount
 * @property {string | null} message
 * @property {number} noProgressCount
 * @property {number | undefined} [delay]
 * @property {string} [fields]
 * @property {boolean} [newCipeDetected]
 * @property {string[]} [verifiableTaskIds]
 * @property {unknown} [autoApplySkipReason]
 */

// After a new CI Attempt is detected, the next poll waits this long, in seconds.
const NEW_CIPE_POLL_DELAY_SECONDS = 60;

/**
 * Prints a CI field: a string as it is, a missing field as undefined, and any other JSON value as JSON, which for a
 * number, a boolean, or null is the text a template literal prints.
 * @param {unknown} value
 * @returns {string}
 */
function show(value) {
  if (typeof value === "string") {
    return value;
  }
  return value === undefined ? "undefined" : JSON.stringify(value);
}

/**
 * Prints a CI field, or N/A when the field is empty.
 * @param {unknown} value
 * @returns {string}
 */
function orNa(value) {
  return value ? show(value) : "N/A";
}

/**
 * Wait-mode, guard, terminal, environment, and throttle messages.
 * @param {Ctx} ctx
 * @returns {Record<string, MessageFn>}
 */
function stateMessages(ctx) {
  const { cipeStatus } = ctx;
  return {
    ci_success: () => "CI passed successfully!",
    cipe_canceled: () => "CI Attempt was canceled.",
    cipe_no_tasks: () => "CI failed but no Nx tasks were recorded.",
    cipe_timed_out: () => "CI Attempt timed out.",
    circuit_breaker: () => "No progress after 13 consecutive polls. Stopping.",
    environment_issue: () => "CI: FAILED | Classification: ENVIRONMENT_STATE",
    environment_rerun_cap: () => "Environment rerun cap (2) exceeded. Bailing.",
    new_cipe_detected: () => `New CI Attempt detected! CI: ${orNa(cipeStatus)}`,
    no_new_cipe: () =>
      "New CI Attempt timeout exceeded. No new CI Attempt detected.",
    polling_timeout: () => "Polling timeout exceeded.",
    self_healing_throttled: () =>
      "Self-healing throttled \u2014 too many unapplied fixes.",
    waiting_for_cipe: () => "Waiting for new CI Attempt...",
  };
}

/**
 * Polling, actionable, and fallback messages.
 * @param {Ctx} ctx
 * @returns {Record<string, MessageFn>}
 */
function actionMessages(ctx) {
  const { cipeStatus, selfHealingStatus, verificationStatus } = ctx;
  return {
    ci_running: () => `CI: ${show(cipeStatus)}`,
    fallback: () =>
      `CI: ${orNa(cipeStatus)} | Self-healing: ${orNa(selfHealingStatus)} | Verification: ${orNa(
        verificationStatus,
      )}`,
    fix_apply_ready: () => "Fix available and verified. Ready to apply.",
    fix_auto_applied: () =>
      "CI: FAILED | Fix auto-applied, new CI Attempt spawning",
    fix_auto_apply_skipped: (extra) =>
      `Fix verified but auto-apply was skipped. ${
        extra?.autoApplySkipReason
          ? `Reason: ${show(extra.autoApplySkipReason)}`
          : "Offer to apply manually."
      }`,
    fix_auto_applying: () => "Fix verified! Auto-applying...",
    fix_failed: () => "Self-healing failed to generate a fix.",
    fix_needs_local_verify: (extra) =>
      `Fix available. ${(extra?.verifiableTaskIds ?? []).length} task(s) need local verification.`,
    fix_needs_review: () =>
      `Fix available but needs review. Verification: ${orNa(verificationStatus)}`,
    flaky_rerun: () =>
      "CI: FAILED | Classification: FLAKY_TASK (auto-rerun in progress)",
    no_fix: () => "CI failed, no fix available.",
    sh_running: () =>
      `CI: ${show(cipeStatus)} | Self-healing: ${show(selfHealingStatus)}`,
    verification_pending: () =>
      `CI: FAILED | Self-healing: COMPLETED | Verification: ${show(verificationStatus)}`,
  };
}

// Codes where noProgressCount resets to 0 (genuine progress occurred)
const resetProgressCodes = new Set([
  "ci_success",
  "fix_auto_applying",
  "fix_auto_apply_skipped",
  "fix_needs_review",
  "fix_apply_ready",
  "fix_needs_local_verify",
]);

/**
 * @param {Ctx} ctx
 * @param {string} msg
 * @returns {string | null}
 */
function formatMessage(ctx, msg) {
  const {
    verbosity,
    cipeStatus,
    selfHealingStatus,
    verificationStatus,
    prevStatus,
    pollCount,
  } = ctx;
  if (verbosity === "minimal") {
    const currentStatus = `${show(cipeStatus)}|${show(selfHealingStatus)}|${show(verificationStatus)}`;
    if (currentStatus === (prevStatus ?? "")) {
      return null;
    }
    return msg;
  }
  if (verbosity === "verbose") {
    return [
      `Poll #${pollCount + 1} | CI: ${orNa(cipeStatus)} | Self-healing: ${orNa(
        selfHealingStatus,
      )} | Verification: ${orNa(verificationStatus)}`,
      msg,
    ].join("\n");
  }
  return `Poll #${pollCount + 1} | ${msg}`;
}

/**
 * @param {Ctx} ctx
 * @param {Decision} decision
 * @returns {Output}
 */
export function buildOutput(ctx, decision) {
  const { noProgressCount, envRerunCount } = ctx;
  const { action, code, extra } = decision;

  // The noProgressCount is already computed before classify() was called.
  // Here we only handle the reset for "genuine progress" done-codes.

  /** @type {Record<string, MessageFn>} */
  const messages = { ...stateMessages(ctx), ...actionMessages(ctx) };
  const msgFn = messages[code];
  const rawMsg = msgFn ? msgFn(extra) : `Unknown: ${code}`;
  const message = formatMessage(ctx, rawMsg);

  /** @type {Output} */
  const result = {
    action,
    code,
    envRerunCount,
    message,
    noProgressCount: resetProgressCodes.has(code) ? 0 : noProgressCount,
  };

  // Add delay
  if (action === "wait") {
    result.delay = WAIT_POLL_SECONDS;
  } else if (action === "poll") {
    result.delay =
      code === "new_cipe_detected"
        ? NEW_CIPE_POLL_DELAY_SECONDS
        : backoff(noProgressCount);
    result.fields = "light";
  }

  // Add extras
  if (code === "new_cipe_detected") {
    result.newCipeDetected = true;
  }
  if (extra?.verifiableTaskIds) {
    result.verifiableTaskIds = extra.verifiableTaskIds;
  }
  if (extra?.autoApplySkipReason) {
    result.autoApplySkipReason = extra.autoApplySkipReason;
  }

  return result;
}
