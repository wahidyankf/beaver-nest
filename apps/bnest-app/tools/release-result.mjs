// The result every release path ends in, and the run state it is built from.
/**
 * The mutable state of one release attempt, read again when a result is built.
 * @typedef {object} ReleaseRunState
 * @property {number} startedAt
 * @property {string[]} evidenceIds
 * @property {string | null} releaseRevision
 * @property {string} fromState
 * @property {string | null} priorSlot
 * @property {string | null} candidateSlot
 * @property {boolean} activationAttempted
 * @property {boolean} activated
 * @property {boolean} routed
 * @property {string} migrationState
 */

/**
 * The record a release path ends in.
 * @typedef {object} ReleaseResult
 * @property {number} durationMs
 * @property {string | null} errorCategory
 * @property {string[]} evidenceIds
 * @property {string} fromState
 * @property {string} migrationState
 * @property {string} nextTransition
 * @property {string} outcome
 * @property {string | null} releaseRevision
 * @property {number} schemaVersion
 * @property {string} toState
 */

/**
 * @param {{ releaseRevision: string | null, fromState: string, toState: string, outcome: string, evidenceIds: string[], startedAt: number, nextTransition: string, errorCategory: string | null, migrationState: string }} fields
 * @returns {ReleaseResult}
 */
export function result(fields) {
  return {
    durationMs: Date.now() - fields.startedAt,
    errorCategory: fields.errorCategory,
    evidenceIds: [...new Set(fields.evidenceIds)],
    fromState: fields.fromState,
    migrationState: fields.migrationState,
    nextTransition: fields.nextTransition,
    outcome: fields.outcome,
    releaseRevision: fields.releaseRevision,
    schemaVersion: 1,
    toState: fields.toState,
  };
}

/**
 * @param {ReleaseRunState} state
 * @returns {ReleaseResult}
 */
export function complete(state) {
  return result({
    errorCategory: null,
    evidenceIds: state.evidenceIds,
    fromState: state.fromState,
    migrationState: state.migrationState,
    nextTransition: "complete",
    outcome: "passed",
    releaseRevision: state.releaseRevision,
    startedAt: state.startedAt,
    toState: "complete",
  });
}

/**
 * @param {ReleaseRunState} state
 * @param {{ outcome: string, nextTransition: string, errorCategory: string | null }} fields
 * @returns {ReleaseResult}
 */
export function stopped(state, fields) {
  return result({
    evidenceIds: state.evidenceIds,
    fromState: state.fromState,
    migrationState: state.migrationState,
    releaseRevision: state.releaseRevision,
    startedAt: state.startedAt,
    toState: "stopped",
    ...fields,
  });
}

/**
 * Returns a state field that an earlier stage recorded. A stage that reads it runs only after
 * the field was set, so a null here means the run state is broken, not a normal outcome.
 * @param {string | null} value
 * @param {string} name
 * @returns {string}
 */
export function recorded(value, name) {
  if (value === null) {
    throw new Error(`release state has no ${name}`);
  }
  return value;
}
