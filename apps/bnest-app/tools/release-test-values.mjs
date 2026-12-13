// Narrowing helpers for test code. Each one checks the value it returns, so a
// wrong shape fails the test with a clear message instead of a later mismatch.

/**
 * @param {unknown} value
 * @returns {string}
 */
export function asText(value) {
  if (typeof value !== "string")
    throw new TypeError(`expected text, got ${typeof value}`);
  return value;
}

/**
 * @param {unknown} value
 * @returns {Error}
 */
export function failure(value) {
  if (!(value instanceof Error)) throw new TypeError("expected an Error");
  return value;
}

/**
 * @param {unknown} value
 * @returns {string[]}
 */
export function violationsOf(value) {
  const error = failure(value);
  if (!("violations" in error) || !Array.isArray(error.violations)) {
    throw new TypeError("expected audit violations");
  }
  return error.violations.map((violation) => asText(violation));
}

/**
 * @param {unknown} value
 * @returns {"blue" | "green"}
 */
export function slotOf(value) {
  if (value !== "blue" && value !== "green")
    throw new TypeError(`expected a slot, got ${String(value)}`);
  return value;
}

/**
 * The deployment state a double reports, with every field the tool reads.
 * @param {"blue" | "green"} activeSlot
 * @param {string} revision
 * @returns {import("./deployment-context.mjs").DeploymentState}
 */
export function deploymentStateFor(activeSlot, revision) {
  return {
    activeSlot,
    activeRevision: revision,
    previousSlot: null,
    previousRevision: null,
    healthChecked: false,
  };
}

/**
 * Reads a field that a test double records dynamically.
 * @param {unknown} value
 * @param {string} key
 * @returns {unknown}
 */
export function fieldOf(value, key) {
  if (typeof value !== "object" || value === null)
    throw new TypeError(`expected an object, got ${typeof value}`);
  return Reflect.get(value, key);
}

/**
 * @param {unknown} value
 * @returns {Buffer}
 */
export function bufferOf(value) {
  if (!Buffer.isBuffer(value)) throw new TypeError("expected a Buffer");
  return value;
}

/**
 * Passes a value a test has already established as present.
 * @template T
 * @param {T | null | undefined} value
 * @returns {T}
 */
export function present(value) {
  if (value === null || value === undefined)
    throw new TypeError("expected a value");
  return value;
}
