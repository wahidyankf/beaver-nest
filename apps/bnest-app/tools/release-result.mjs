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
 * @param {ReleaseRunState} state
 */
export function complete(state) {
  return result({
    releaseRevision: state.releaseRevision,
    fromState: state.fromState,
    toState: "complete",
    outcome: "passed",
    evidenceIds: state.evidenceIds,
    startedAt: state.startedAt,
    nextTransition: "complete",
    errorCategory: null,
    migrationState: state.migrationState,
  });
}

/**
 * @param {ReleaseRunState} state
 * @param {{ outcome: string, nextTransition: string, errorCategory: string | null }} fields
 */
export function stopped(state, fields) {
  return result({
    releaseRevision: state.releaseRevision,
    fromState: state.fromState,
    toState: "stopped",
    evidenceIds: state.evidenceIds,
    startedAt: state.startedAt,
    migrationState: state.migrationState,
    ...fields,
  });
}

/**
 * @param {{ releaseRevision: string | null, fromState: string, toState: string, outcome: string, evidenceIds: string[], startedAt: number, nextTransition: string, errorCategory: string | null, migrationState: string }} fields
 */
export function result(fields) {
  return {
    schemaVersion: 1,
    releaseRevision: fields.releaseRevision,
    fromState: fields.fromState,
    toState: fields.toState,
    outcome: fields.outcome,
    evidenceIds: [...new Set(fields.evidenceIds)],
    durationMs: Date.now() - fields.startedAt,
    nextTransition: fields.nextTransition,
    errorCategory: fields.errorCategory,
    migrationState: fields.migrationState,
  };
}

/**
 * Returns a state field that an earlier stage recorded. A stage that reads it runs only after
 * the field was set, so a null here means the run state is broken, not a normal outcome.
 * @param {string | null} value
 * @param {string} name
 * @returns {string}
 */
export function recorded(value, name) {
  if (value === null) throw new Error(`release state has no ${name}`);
  return value;
}
