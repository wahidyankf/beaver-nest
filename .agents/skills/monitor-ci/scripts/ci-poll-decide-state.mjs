// Reads the poll command line and derives the timeouts, change checks, and the no-progress count.

const SECONDS_PER_MINUTE = 60;
// While waiting for a new CI Attempt the monitor polls this often, in seconds.
export const WAIT_POLL_SECONDS = 30;
// The timeout estimate assumes the backoff advances one step for every this many polls.
const POLLS_PER_BACKOFF_STEP = 2;
// Delays between polls in normal mode, in seconds, one per backoff step.
const FIRST_BACKOFF_SECONDS = 60;
const SECOND_BACKOFF_SECONDS = 90;
const THIRD_BACKOFF_SECONDS = 120;
const LAST_BACKOFF_SECONDS = 180;
const BACKOFF_DELAYS_SECONDS = [
  FIRST_BACKOFF_SECONDS,
  SECOND_BACKOFF_SECONDS,
  THIRD_BACKOFF_SECONDS,
  LAST_BACKOFF_SECONDS,
];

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
 * The CI fields read from the ci_information JSON. The JSON is untrusted, so each status keeps the value it arrived
 * with, unchecked; only the task id lists and the failure classification are narrowed.
 * @typedef {object} CiFields
 * @property {unknown} autoApplySkipReason
 * @property {unknown} autoApplySkipped
 * @property {unknown} cipeStatus
 * @property {unknown} cipeUrl
 * @property {unknown} commitSha
 * @property {unknown} couldAutoApplyTasks
 * @property {string[]} failedTaskIds
 * @property {string | null} failureClassification
 * @property {unknown} selfHealingEnabled
 * @property {unknown} selfHealingSkippedReason
 * @property {unknown} selfHealingStatus
 * @property {unknown} userAction
 * @property {unknown} verificationStatus
 * @property {string[]} verifiedTaskIds
 */

/**
 * Arguments plus the CI fields.
 * @typedef {Args & CiFields} Base
 */

/**
 * Base plus the no-progress count derived from the input state.
 * @typedef {Base & { noProgressCount: number }} Ctx
 */

/**
 * @typedef {{ verifiableTaskIds?: string[] | undefined, autoApplySkipReason?: unknown }} DecisionExtra
 */

/**
 * @typedef {{ action: string, code: string, extra?: DecisionExtra | undefined }} Decision
 */

/**
 * parseInt keeps the leading-digit parsing the flags rely on; Number would turn "12abc" into NaN.
 * A missing value parses as NaN, as it did when the value was converted with String.
 * @param {string | null | undefined} text
 * @returns {number}
 */
function parseCount(text) {
  // oxlint-disable-next-line unicorn/prefer-number-coercion -- parseInt keeps leading-digit parsing; Number would turn "12abc" into NaN
  return Number.parseInt(text ?? "", 10);
}

/**
 * The fallback for a missing or empty flag value, as `value || fallback` gives for a string.
 * @param {string | null | undefined} value
 * @param {string} fallback
 * @returns {string}
 */
function orDefault(value, fallback) {
  return value === null || value === undefined || value === ""
    ? fallback
    : value;
}

/**
 * Zero for a count that did not parse, as `count || 0` gives.
 * @param {number} count
 * @returns {number}
 */
function orZero(count) {
  return Number.isNaN(count) ? 0 : count;
}

/**
 * @param {string[]} args
 * @returns {Args}
 */
export function readState(args) {
  /**
   * @param {string} name
   * @returns {boolean}
   */
  const getFlag = (name) => args.includes(name);
  /**
   * @param {string} name
   * @returns {string | null}
   */
  const getArg = (name) => {
    const idx = args.indexOf(name);
    if (idx === -1 || idx + 1 >= args.length) {
      return null;
    }
    return args[idx + 1] ?? null;
  };
  const [ciInfoJson, pollCountArg, verbosityArg] = args;
  const elapsedArg = getArg("--elapsed-seconds");
  return {
    ciInfoJson,
    // Wall-clock seconds since monitoring began (carried across attempts); null when
    // the orchestrator does not supply it (isTimedOut then estimates from poll cadence).
    elapsedSeconds: elapsedArg === null ? null : parseCount(elapsedArg),
    envRerunCount: parseCount(orDefault(getArg("--env-rerun-count"), "0")),
    expectedSha: getArg("--expected-sha"),
    inputNoProgressCount: parseCount(
      orDefault(getArg("--no-progress-count"), "0"),
    ),
    newCipeTimeoutSeconds:
      parseCount(orDefault(getArg("--new-cipe-timeout"), "0")) *
      SECONDS_PER_MINUTE,
    pollCount: orZero(parseCount(pollCountArg)),
    prevCipeStatus: getArg("--prev-cipe-status"),
    prevCipeUrl: getArg("--prev-cipe-url"),
    prevFailureClassification: getArg("--prev-failure-classification"),
    prevShStatus: getArg("--prev-sh-status"),
    prevStatus: getArg("--prev-status"),
    prevVerificationStatus: getArg("--prev-verification-status"),
    // Flags are documented in minutes; convert to seconds for internal comparison.
    timeoutSeconds:
      parseCount(orDefault(getArg("--timeout"), "0")) * SECONDS_PER_MINUTE,
    verbosity: orDefault(verbosityArg, "medium"),
    waitMode: getFlag("--wait-mode"),
  };
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null;
}

/**
 * @param {unknown} item
 * @returns {item is string}
 */
function isString(item) {
  return typeof item === "string";
}

/**
 * @param {unknown} value
 * @returns {string[]}
 */
function taskIds(value) {
  return Array.isArray(value) ? value.filter((item) => isString(item)) : [];
}

/**
 * Reads the CI fields from the parsed ci_information JSON. A value that is not an object has no fields.
 * @param {unknown} parsed
 * @returns {CiFields}
 */
export function readCiFields(parsed) {
  const {
    autoApplySkipReason,
    autoApplySkipped,
    cipeStatus,
    cipeUrl,
    commitSha,
    couldAutoApplyTasks,
    failedTaskIds,
    failureClassification,
    selfHealingEnabled,
    selfHealingSkippedReason,
    selfHealingStatus,
    userAction,
    verificationStatus,
    verifiedTaskIds,
  } = isRecord(parsed) ? parsed : {};
  return {
    autoApplySkipReason,
    autoApplySkipped,
    cipeStatus,
    cipeUrl,
    commitSha,
    couldAutoApplyTasks,
    failedTaskIds: taskIds(failedTaskIds),
    failureClassification:
      typeof failureClassification === "string"
        ? failureClassification.toLowerCase()
        : null,
    selfHealingEnabled,
    selfHealingSkippedReason,
    selfHealingStatus,
    userAction,
    verificationStatus,
    verifiedTaskIds: taskIds(verifiedTaskIds),
  };
}

/**
 * @param {number} count
 * @returns {number | undefined}
 */
export function backoff(count) {
  return BACKOFF_DELAYS_SECONDS[
    Math.min(count, BACKOFF_DELAYS_SECONDS.length - 1)
  ];
}

/**
 * @param {Base} ctx
 * @returns {boolean}
 */
export function hasStateChanged(ctx) {
  if (ctx.prevCipeStatus && ctx.cipeStatus !== ctx.prevCipeStatus) {
    return true;
  }
  if (ctx.prevShStatus && ctx.selfHealingStatus !== ctx.prevShStatus) {
    return true;
  }
  if (
    ctx.prevVerificationStatus &&
    ctx.verificationStatus !== ctx.prevVerificationStatus
  ) {
    return true;
  }
  if (
    ctx.prevFailureClassification &&
    ctx.failureClassification !== ctx.prevFailureClassification
  ) {
    return true;
  }
  return false;
}

/**
 * @param {Base} ctx
 * @returns {boolean}
 */
export function isTimedOut(ctx) {
  if (ctx.timeoutSeconds <= 0) {
    return false;
  }
  // Prefer real wall-clock elapsed (carried across attempts) so --timeout caps
  // total monitor duration, not a single invocation.
  if (ctx.elapsedSeconds !== null && !Number.isNaN(ctx.elapsedSeconds)) {
    return ctx.elapsedSeconds >= ctx.timeoutSeconds;
  }
  // Fallback: estimate elapsed from poll cadence within this invocation.
  const avgDelay =
    ctx.pollCount === 0
      ? 0
      : backoff(Math.floor(ctx.pollCount / POLLS_PER_BACKOFF_STEP));
  return ctx.pollCount * (avgDelay ?? Number.NaN) >= ctx.timeoutSeconds;
}

/**
 * @param {Base} ctx
 * @returns {boolean}
 */
export function isWaitTimedOut(ctx) {
  if (ctx.newCipeTimeoutSeconds <= 0) {
    return false;
  }
  return ctx.pollCount * WAIT_POLL_SECONDS >= ctx.newCipeTimeoutSeconds;
}

/**
 * @param {Base} ctx
 * @returns {boolean}
 */
export function isNewCipe(ctx) {
  const cipeUrlChanged = Boolean(
    ctx.prevCipeUrl && ctx.cipeUrl && ctx.cipeUrl !== ctx.prevCipeUrl,
  );
  const expectedCommitArrived = Boolean(
    ctx.expectedSha && ctx.commitSha && ctx.commitSha === ctx.expectedSha,
  );
  return cipeUrlChanged || expectedCommitArrived;
}

/**
 * A task id is project:target[:configuration]; an e2e task has e2e in its target.
 * @param {string} t
 * @returns {boolean}
 */
function isE2e(t) {
  const [, target = ""] = t.split(":");
  return target.includes("e2e");
}

/**
 * @param {Base} ctx
 * @returns {{ category: string, verifiableTaskIds?: string[] }}
 */
export function categorizeTasks(ctx) {
  const verifiedSet = new Set(ctx.verifiedTaskIds);
  const unverified = ctx.failedTaskIds.filter((t) => !verifiedSet.has(t));
  if (unverified.length === 0) {
    return { category: "all_verified" };
  }

  const e2e = unverified.filter((t) => isE2e(t));
  if (e2e.length === unverified.length) {
    return { category: "e2e_only" };
  }

  const verifiable = unverified.filter((t) => !isE2e(t));
  return { category: "needs_local_verify", verifiableTaskIds: verifiable };
}

/**
 * Wait mode keeps the count unchanged; normal mode resets on any state change.
 * @param {Base} ctx
 * @returns {number}
 */
export function nextNoProgressCount(ctx) {
  if (ctx.waitMode) {
    return isNewCipe(ctx) ? 0 : ctx.inputNoProgressCount;
  }
  if (isNewCipe(ctx) || hasStateChanged(ctx)) {
    return 0;
  }
  return ctx.inputNoProgressCount + 1;
}
