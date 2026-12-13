// Message templates and the JSON result shape for each decision.
import { backoff } from "./ci-poll-decide-state.mjs";

/** @typedef {import("./ci-poll-decide-state.mjs").Ctx} Ctx */
/** @typedef {import("./ci-poll-decide-state.mjs").Decision} Decision */

/**
 * Wait-mode, guard, terminal, environment, and throttle messages.
 * @param {Ctx} ctx
 * @returns {Record<string, (extra?: any) => string>}
 */
function stateMessages(ctx) {
  const { cipeStatus } = ctx;
  return {
    // wait mode
    new_cipe_detected: () =>
      `New CI Attempt detected! CI: ${cipeStatus || "N/A"}`,
    no_new_cipe: () =>
      "New CI Attempt timeout exceeded. No new CI Attempt detected.",
    waiting_for_cipe: () => "Waiting for new CI Attempt...",

    // guards
    polling_timeout: () => "Polling timeout exceeded.",
    circuit_breaker: () => "No progress after 13 consecutive polls. Stopping.",

    // terminal
    ci_success: () => "CI passed successfully!",
    cipe_canceled: () => "CI Attempt was canceled.",
    cipe_timed_out: () => "CI Attempt timed out.",
    cipe_no_tasks: () => "CI failed but no Nx tasks were recorded.",

    // environment
    environment_rerun_cap: () => "Environment rerun cap (2) exceeded. Bailing.",
    environment_issue: () => "CI: FAILED | Classification: ENVIRONMENT_STATE",

    // throttled
    self_healing_throttled: () =>
      "Self-healing throttled \u2014 too many unapplied fixes.",
  };
}

/**
 * Polling, actionable, and fallback messages.
 * @param {Ctx} ctx
 * @returns {Record<string, (extra?: any) => string>}
 */
function actionMessages(ctx) {
  const { cipeStatus, selfHealingStatus, verificationStatus } = ctx;
  return {
    // polling
    ci_running: () => `CI: ${cipeStatus}`,
    sh_running: () => `CI: ${cipeStatus} | Self-healing: ${selfHealingStatus}`,
    flaky_rerun: () =>
      "CI: FAILED | Classification: FLAKY_TASK (auto-rerun in progress)",
    fix_auto_applied: () =>
      "CI: FAILED | Fix auto-applied, new CI Attempt spawning",
    verification_pending: () =>
      `CI: FAILED | Self-healing: COMPLETED | Verification: ${verificationStatus}`,

    // actionable
    fix_auto_applying: () => "Fix verified! Auto-applying...",
    fix_auto_apply_skipped: (extra) =>
      `Fix verified but auto-apply was skipped. ${
        extra?.autoApplySkipReason
          ? `Reason: ${extra.autoApplySkipReason}`
          : "Offer to apply manually."
      }`,
    fix_needs_review: () =>
      `Fix available but needs review. Verification: ${
        verificationStatus || "N/A"
      }`,
    fix_apply_ready: () => "Fix available and verified. Ready to apply.",
    fix_needs_local_verify: (extra) =>
      `Fix available. ${extra.verifiableTaskIds.length} task(s) need local verification.`,
    fix_failed: () => "Self-healing failed to generate a fix.",
    no_fix: () => "CI failed, no fix available.",

    // fallback
    fallback: () =>
      `CI: ${cipeStatus || "N/A"} | Self-healing: ${
        selfHealingStatus || "N/A"
      } | Verification: ${verificationStatus || "N/A"}`,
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
    const currentStatus = `${cipeStatus}|${selfHealingStatus}|${verificationStatus}`;
    if (currentStatus === (prevStatus || "")) return null;
    return msg;
  }
  if (verbosity === "verbose") {
    return [
      `Poll #${pollCount + 1} | CI: ${cipeStatus || "N/A"} | Self-healing: ${
        selfHealingStatus || "N/A"
      } | Verification: ${verificationStatus || "N/A"}`,
      msg,
    ].join("\n");
  }
  return `Poll #${pollCount + 1} | ${msg}`;
}

/**
 * @param {Ctx} ctx
 * @param {Decision} decision
 * @returns {Record<string, any>}
 */
export function buildOutput(ctx, decision) {
  const { noProgressCount, envRerunCount } = ctx;
  const { action, code, extra } = decision;

  // noProgressCount is already computed before classify() was called.
  // Here we only handle the reset for "genuine progress" done-codes.

  /** @type {Record<string, (extra?: any) => string>} */
  const messages = { ...stateMessages(ctx), ...actionMessages(ctx) };
  const msgFn = messages[code];
  const rawMsg = msgFn ? msgFn(extra) : `Unknown: ${code}`;
  const message = formatMessage(ctx, rawMsg);

  /** @type {{ action: string, code: string, message: string | null, noProgressCount: number, envRerunCount: number, delay?: number | undefined, fields?: string, newCipeDetected?: boolean, verifiableTaskIds?: string[], autoApplySkipReason?: any }} */
  const result = {
    action,
    code,
    message,
    noProgressCount: resetProgressCodes.has(code) ? 0 : noProgressCount,
    envRerunCount,
  };

  // Add delay
  if (action === "wait") {
    result.delay = 30;
  } else if (action === "poll") {
    result.delay = code === "new_cipe_detected" ? 60 : backoff(noProgressCount);
    result.fields = "light";
  }

  // Add extras
  if (code === "new_cipe_detected") result.newCipeDetected = true;
  if (extra?.verifiableTaskIds)
    result.verifiableTaskIds = extra.verifiableTaskIds;
  if (extra?.autoApplySkipReason)
    result.autoApplySkipReason = extra.autoApplySkipReason;

  return result;
}
