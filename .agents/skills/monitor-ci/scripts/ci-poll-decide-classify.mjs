// Pure decision tree: maps the CI state to one action and code.
import {
  categorizeTasks,
  isNewCipe,
  isTimedOut,
  isWaitTimedOut,
} from "./ci-poll-decide-state.mjs";

/** @typedef {import("./ci-poll-decide-state.mjs").Ctx} Ctx */
/** @typedef {import("./ci-poll-decide-state.mjs").Decision} Decision */

// The circuit breaker stops the monitor after this many polls without progress.
const CIRCUIT_BREAKER_POLLS = 13;
// Environment reruns stop after this many attempts.
const ENV_RERUN_CAP = 2;

// ============================================================
// classify() — pure decision tree
//
// Returns: { action: 'poll'|'wait'|'done', code: string, extra? }
//
// Decision priority (top wins):
//   WAIT MODE:
//     1. new CI Attempt detected         → poll  (new_cipe_detected)
//     2. wait timed out                  → done  (no_new_cipe)
//     3. still waiting                   → wait  (waiting_for_cipe)
//   NORMAL MODE:
//     4. polling timeout                 → done  (polling_timeout)
//     5. circuit breaker (13 polls)      → done  (circuit_breaker)
//     6. CI succeeded                    → done  (ci_success)
//     7. CI canceled                     → done  (cipe_canceled)
//     8. CI timed out                    → done  (cipe_timed_out)
//     9. CI failed, no tasks recorded    → done  (cipe_no_tasks)
//    10. environment failure             → done  (environment_rerun_cap | environment_issue)
//    11. self-healing throttled          → done  (self_healing_throttled)
//    12. CI in progress / not started    → poll  (ci_running)
//    13. self-healing in progress        → poll  (sh_running)
//    14. flaky task auto-rerun           → poll  (flaky_rerun)
//    15. fix auto-applied                → poll  (fix_auto_applied)
//    16. auto-apply: skipped             → done  (fix_auto_apply_skipped)
//    17. auto-apply: verification pending→ poll  (verification_pending)
//    18. auto-apply: verified            → done  (fix_auto_applying)
//    19. fix: verification failed/none   → done  (fix_needs_review)
//    20. fix: all/e2e verified           → done  (fix_apply_ready)
//    21. fix: needs local verify         → done  (fix_needs_local_verify)
//    22. self-healing failed             → done  (fix_failed)
//    23. no fix available                → done  (no_fix)
//    24. fallback                        → poll  (fallback)
// ============================================================

/**
 * @param {Ctx} ctx
 * @returns {Decision}
 */
function classifyWait(ctx) {
  if (isNewCipe(ctx)) {
    return { action: "poll", code: "new_cipe_detected" };
  }
  // The total --timeout budget also caps time spent waiting for a new CI
  // Attempt, so it must win over --new-cipe-timeout here; otherwise a long
  // wait (or a sequence of apply and wait cycles) could run past --timeout.
  if (isTimedOut(ctx)) {
    return { action: "done", code: "polling_timeout" };
  }
  if (isWaitTimedOut(ctx)) {
    return { action: "done", code: "no_new_cipe" };
  }
  return { action: "wait", code: "waiting_for_cipe" };
}

/**
 * Guards, terminal CI states, environment failures, and throttling.
 * @param {Ctx} ctx
 * @returns {Decision | null}
 */
function classifyTerminal(ctx) {
  const {
    cipeStatus,
    failedTaskIds,
    selfHealingStatus,
    failureClassification,
    envRerunCount,
    selfHealingSkippedReason,
    noProgressCount,
  } = ctx;
  if (isTimedOut(ctx)) {
    return { action: "done", code: "polling_timeout" };
  }
  if (noProgressCount >= CIRCUIT_BREAKER_POLLS) {
    return { action: "done", code: "circuit_breaker" };
  }
  if (cipeStatus === "SUCCEEDED") {
    return { action: "done", code: "ci_success" };
  }
  if (cipeStatus === "CANCELED") {
    return { action: "done", code: "cipe_canceled" };
  }
  if (cipeStatus === "TIMED_OUT") {
    return { action: "done", code: "cipe_timed_out" };
  }
  if (
    cipeStatus === "FAILED" &&
    failedTaskIds.length === 0 &&
    (selfHealingStatus === undefined || selfHealingStatus === null)
  ) {
    return { action: "done", code: "cipe_no_tasks" };
  }
  if (failureClassification === "environment_state") {
    return {
      action: "done",
      code:
        envRerunCount >= ENV_RERUN_CAP
          ? "environment_rerun_cap"
          : "environment_issue",
    };
  }
  if (selfHealingSkippedReason === "THROTTLED") {
    return { action: "done", code: "self_healing_throttled" };
  }
  return null;
}

/**
 * Work still in progress: CI, self-healing, flaky reruns, and applied fixes.
 * @param {Ctx} ctx
 * @returns {Decision | null}
 */
function classifyRunning(ctx) {
  const {
    cipeStatus,
    selfHealingStatus,
    selfHealingSkippedReason,
    failureClassification,
    userAction,
  } = ctx;
  if (cipeStatus === "IN_PROGRESS" || cipeStatus === "NOT_STARTED") {
    return { action: "poll", code: "ci_running" };
  }
  if (
    (selfHealingStatus === "IN_PROGRESS" ||
      selfHealingStatus === "NOT_STARTED") &&
    !selfHealingSkippedReason
  ) {
    return { action: "poll", code: "sh_running" };
  }
  if (failureClassification === "flaky_task") {
    return { action: "poll", code: "flaky_rerun" };
  }
  if (userAction === "APPLIED_AUTOMATICALLY") {
    return { action: "poll", code: "fix_auto_applied" };
  }
  return null;
}

/**
 * Auto-apply path; a failed or unexecutable verification falls through to the fix block.
 * @param {Ctx} ctx
 * @returns {Decision | null}
 */
function classifyAutoApply(ctx) {
  if (ctx.couldAutoApplyTasks !== true) {
    return null;
  }
  const { autoApplySkipped, autoApplySkipReason, verificationStatus } = ctx;
  if (autoApplySkipped === true) {
    return {
      action: "done",
      code: "fix_auto_apply_skipped",
      extra: { autoApplySkipReason },
    };
  }
  if (
    verificationStatus === "NOT_STARTED" ||
    verificationStatus === "IN_PROGRESS"
  ) {
    return { action: "poll", code: "verification_pending" };
  }
  if (verificationStatus === "COMPLETED") {
    return { action: "done", code: "fix_auto_applying" };
  }
  return null;
}

/**
 * @param {Ctx} ctx
 * @returns {Decision}
 */
function classifyCompletedFix(ctx) {
  const { verificationStatus, couldAutoApplyTasks } = ctx;
  if (
    verificationStatus === "FAILED" ||
    verificationStatus === "NOT_EXECUTABLE" ||
    (couldAutoApplyTasks !== true && !verificationStatus)
  ) {
    return { action: "done", code: "fix_needs_review" };
  }
  const tasks = categorizeTasks(ctx);
  if (tasks.category === "all_verified" || tasks.category === "e2e_only") {
    return { action: "done", code: "fix_apply_ready" };
  }
  return {
    action: "done",
    code: "fix_needs_local_verify",
    extra: { verifiableTaskIds: tasks.verifiableTaskIds },
  };
}

/**
 * Fix available, failed, or not possible.
 * @param {Ctx} ctx
 * @returns {Decision | null}
 */
function classifyFix(ctx) {
  const { cipeStatus, selfHealingStatus, selfHealingEnabled } = ctx;
  if (selfHealingStatus === "COMPLETED") {
    return classifyCompletedFix(ctx);
  }
  if (selfHealingStatus === "FAILED") {
    return { action: "done", code: "fix_failed" };
  }
  if (
    cipeStatus === "FAILED" &&
    (selfHealingEnabled === false || selfHealingStatus === "NOT_EXECUTABLE")
  ) {
    return { action: "done", code: "no_fix" };
  }
  return null;
}

/**
 * @param {Ctx} ctx
 * @returns {Decision}
 */
export function classify(ctx) {
  if (ctx.waitMode) {
    return classifyWait(ctx);
  }
  return (
    classifyTerminal(ctx) ??
    classifyRunning(ctx) ??
    classifyAutoApply(ctx) ??
    classifyFix(ctx) ?? { action: "poll", code: "fallback" }
  );
}
