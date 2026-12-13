// Reads the poll command line and derives the timeouts, change checks, and the no-progress count.

/**
 * Parsed command-line arguments.
 * @typedef {object} Args
 * @property {string | undefined} ciInfoJson
 * @property {number} pollCount
 * @property {string} verbosity
 * @property {boolean} waitMode
 * @property {string | null} prevCipeUrl
 * @property {string | null} expectedSha
 * @property {string | null} prevStatus
 * @property {number} timeoutSeconds
 * @property {number} newCipeTimeoutSeconds
 * @property {number | null} elapsedSeconds
 * @property {number} envRerunCount
 * @property {number} inputNoProgressCount
 * @property {string | null} prevCipeStatus
 * @property {string | null} prevShStatus
 * @property {string | null} prevVerificationStatus
 * @property {string | null} prevFailureClassification
 */

/**
 * Arguments plus the CI fields (untrusted JSON, typed loosely).
 * @typedef {Args & {
 *   cipeStatus: any,
 *   selfHealingStatus: any,
 *   verificationStatus: any,
 *   selfHealingEnabled: any,
 *   selfHealingSkippedReason: any,
 *   failureClassification: string | null,
 *   failedTaskIds: any,
 *   verifiedTaskIds: any,
 *   couldAutoApplyTasks: any,
 *   autoApplySkipped: any,
 *   autoApplySkipReason: any,
 *   userAction: any,
 *   cipeUrl: any,
 *   commitSha: any,
 * }} Base
 */

/**
 * Base plus the no-progress count derived from the input state.
 * @typedef {Base & { noProgressCount: number }} Ctx
 */

/**
 * @typedef {{ action: string, code: string, extra?: { verifiableTaskIds?: string[] | undefined, autoApplySkipReason?: any } | undefined }} Decision
 */

/**
 * parseInt keeps the leading-digit parsing the flags rely on; Number would turn "12abc" into NaN.
 * @param {string | null | undefined} text
 * @returns {number}
 */
function parseCount(text) {
  // oxlint-disable-next-line unicorn/prefer-number-coercion -- parseInt keeps leading-digit parsing; Number would turn "12abc" into NaN
  return parseInt(String(text), 10);
}

/**
 * @param {string[]} args
 * @returns {Args}
 */
export function readState(args) {
  /** @param {string} name */
  const getFlag = (name) => args.includes(name);
  /** @param {string} name */
  const getArg = (name) => {
    const idx = args.indexOf(name);
    if (idx === -1 || idx + 1 >= args.length) return null;
    return args[idx + 1] ?? null;
  };
  const elapsedArg = getArg("--elapsed-seconds");
  return {
    ciInfoJson: args[0],
    pollCount: parseCount(args[1]) || 0,
    verbosity: args[2] || "medium",
    waitMode: getFlag("--wait-mode"),
    prevCipeUrl: getArg("--prev-cipe-url"),
    expectedSha: getArg("--expected-sha"),
    prevStatus: getArg("--prev-status"),
    // Flags are documented in minutes; convert to seconds for internal comparison.
    timeoutSeconds: parseCount(getArg("--timeout") || "0") * 60,
    newCipeTimeoutSeconds: parseCount(getArg("--new-cipe-timeout") || "0") * 60,
    // Wall-clock seconds since monitoring began (carried across attempts); null when
    // the orchestrator does not supply it (isTimedOut then estimates from poll cadence).
    elapsedSeconds: elapsedArg === null ? null : parseCount(elapsedArg),
    envRerunCount: parseCount(getArg("--env-rerun-count") || "0"),
    inputNoProgressCount: parseCount(getArg("--no-progress-count") || "0"),
    prevCipeStatus: getArg("--prev-cipe-status"),
    prevShStatus: getArg("--prev-sh-status"),
    prevVerificationStatus: getArg("--prev-verification-status"),
    prevFailureClassification: getArg("--prev-failure-classification"),
  };
}

/**
 * @param {number} count
 * @returns {number | undefined}
 */
export function backoff(count) {
  const delays = [60, 90, 120, 180];
  return delays[Math.min(count, delays.length - 1)];
}

/**
 * @param {Base} ctx
 * @returns {boolean}
 */
export function hasStateChanged(ctx) {
  if (ctx.prevCipeStatus && ctx.cipeStatus !== ctx.prevCipeStatus) return true;
  if (ctx.prevShStatus && ctx.selfHealingStatus !== ctx.prevShStatus)
    return true;
  if (
    ctx.prevVerificationStatus &&
    ctx.verificationStatus !== ctx.prevVerificationStatus
  )
    return true;
  if (
    ctx.prevFailureClassification &&
    ctx.failureClassification !== ctx.prevFailureClassification
  )
    return true;
  return false;
}

/**
 * @param {Base} ctx
 * @returns {boolean}
 */
export function isTimedOut(ctx) {
  if (ctx.timeoutSeconds <= 0) return false;
  // Prefer real wall-clock elapsed (carried across attempts) so --timeout caps
  // total monitor duration, not a single invocation.
  if (ctx.elapsedSeconds !== null && !Number.isNaN(ctx.elapsedSeconds))
    return ctx.elapsedSeconds >= ctx.timeoutSeconds;
  // Fallback: estimate elapsed from poll cadence within this invocation.
  const avgDelay =
    ctx.pollCount === 0 ? 0 : backoff(Math.floor(ctx.pollCount / 2));
  return ctx.pollCount * (avgDelay ?? NaN) >= ctx.timeoutSeconds;
}

/**
 * @param {Base} ctx
 * @returns {boolean}
 */
export function isWaitTimedOut(ctx) {
  if (ctx.newCipeTimeoutSeconds <= 0) return false;
  return ctx.pollCount * 30 >= ctx.newCipeTimeoutSeconds;
}

/**
 * @param {Base} ctx
 * @returns {boolean}
 */
export function isNewCipe(ctx) {
  return Boolean(
    (ctx.prevCipeUrl && ctx.cipeUrl && ctx.cipeUrl !== ctx.prevCipeUrl) ||
    (ctx.expectedSha && ctx.commitSha && ctx.commitSha === ctx.expectedSha),
  );
}

/**
 * @param {string} t
 * @returns {boolean}
 */
function isE2e(t) {
  const parts = t.split(":");
  return parts.length >= 2 && (parts[1] ?? "").includes("e2e");
}

/**
 * @param {Base} ctx
 * @returns {{ category: string, verifiableTaskIds?: string[] }}
 */
export function categorizeTasks(ctx) {
  const verifiedSet = new Set(ctx.verifiedTaskIds);
  /** @type {string[]} */
  const failedIds = ctx.failedTaskIds;
  const unverified = failedIds.filter((t) => !verifiedSet.has(t));
  if (unverified.length === 0) return { category: "all_verified" };

  const e2e = unverified.filter((t) => isE2e(t));
  if (e2e.length === unverified.length) return { category: "e2e_only" };

  const verifiable = unverified.filter((t) => !isE2e(t));
  return { category: "needs_local_verify", verifiableTaskIds: verifiable };
}

/**
 * Wait mode keeps the count unchanged; normal mode resets on any state change.
 * @param {Base} ctx
 * @returns {number}
 */
export function nextNoProgressCount(ctx) {
  if (ctx.waitMode) return isNewCipe(ctx) ? 0 : ctx.inputNoProgressCount;
  if (isNewCipe(ctx) || hasStateChanged(ctx)) return 0;
  return ctx.inputNoProgressCount + 1;
}
