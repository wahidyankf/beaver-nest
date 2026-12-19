// The error a release stops with. Its category names the stage that failed, and its
// outcome says whether the release failed, was deferred, or was queued.
export class ReleaseError extends Error {
  /**
   * @param {string} category
   * @param {string} message
   * @param {string} [outcome]
   */
  constructor(category, message, outcome = "failed") {
    super(message);
    this.name = "ReleaseError";
    /** @type {string} */
    this.category = category;
    /** @type {string} */
    this.outcome = outcome;
  }
}

// Runs a step that has no await, now, and wraps its value or its error in a promise. The
// step runs synchronously, as an async function body does, and a throw becomes a rejection.
/**
 * @template T The value the step returns.
 * @param {() => T} step
 * @returns {Promise<Awaited<T>>}
 */
export function settled(step) {
  return new Promise((resolve) => {
    resolve(Promise.resolve(step()));
  });
}

/**
 * The code property of a thrown value, when it has one.
 * @param {unknown} error
 * @returns {unknown}
 */
export function errorCode(error) {
  return typeof error === "object" && error !== null && "code" in error
    ? error.code
    : undefined;
}

/**
 * The message of a thrown value, when it has one.
 * @param {unknown} error
 * @returns {unknown}
 */
export function messageOf(error) {
  return typeof error === "object" && error !== null && "message" in error
    ? error.message
    : undefined;
}
