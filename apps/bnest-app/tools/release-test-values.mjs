// Narrowing helpers for test code. Each one checks the value it returns, so a
// wrong shape fails the test with a clear message instead of a later mismatch.

/**
 * @param {unknown} value
 * @returns {string}
 */
export function asText(value) {
  if (typeof value !== "string") {
    throw new TypeError(`expected text, got ${typeof value}`);
  }
  return value;
}

/**
 * @param {unknown} value
 * @returns {Error}
 */
export function failure(value) {
  if (!(value instanceof Error)) {
    throw new TypeError("expected an Error");
  }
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
  if (value !== "blue" && value !== "green") {
    throw new TypeError(`expected a slot, got ${String(value)}`);
  }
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
    activeRevision: revision,
    activeSlot,
    healthChecked: false,
    previousRevision: null,
    previousSlot: null,
  };
}

/**
 * Reads a field that a test double records dynamically.
 * @param {unknown} value
 * @param {string} key
 * @returns {unknown}
 */
export function fieldOf(value, key) {
  if (typeof value !== "object" || value === null) {
    throw new TypeError(`expected an object, got ${typeof value}`);
  }
  return Reflect.get(value, key);
}

/**
 * Reads the text at a path of keys through nested objects, such as a script in package.json.
 * @param {unknown} value
 * @param {...string} keys
 * @returns {string}
 */
export function textAt(value, ...keys) {
  let current = value;
  for (const key of keys) {
    current = fieldOf(current, key);
  }
  return asText(current);
}

/**
 * Parses JSON a test reads, as a value whose shape the test still has to check.
 * @param {string} text
 * @returns {unknown}
 */
export function parsedJson(text) {
  /** @type {unknown} */
  const parsed = JSON.parse(text);
  return parsed;
}

// The permission bits of a file mode: the low nine bits, rwx for owner, group and others.
const permissionModulus = 0o1000;

/**
 * @param {number} mode
 * @returns {number}
 */
export function permissionBits(mode) {
  return mode % permissionModulus;
}

/**
 * @param {unknown} value
 * @returns {Buffer}
 */
export function bufferOf(value) {
  if (!Buffer.isBuffer(value)) {
    throw new TypeError("expected a Buffer");
  }
  return value;
}

/**
 * Passes a value a test has already established as present.
 * @template T The type of the present value.
 * @param {T | null | undefined} value
 * @returns {T}
 */
export function present(value) {
  if (value === null || value === undefined) {
    throw new TypeError("expected a value");
  }
  return value;
}

/**
 * Reads back the deployment state a file-backed double wrote, field by field.
 * @param {unknown} value
 * @returns {import("./deployment-context.mjs").DeploymentState}
 */
export function deploymentStateOf(value) {
  const activeRevision = fieldOf(value, "activeRevision") ?? null;
  const previousRevision = fieldOf(value, "previousRevision") ?? null;
  const previousSlot = fieldOf(value, "previousSlot") ?? null;
  return {
    activeRevision: activeRevision === null ? null : asText(activeRevision),
    activeSlot: slotOf(fieldOf(value, "activeSlot")),
    healthChecked: fieldOf(value, "healthChecked") === true,
    previousRevision:
      previousRevision === null ? null : asText(previousRevision),
    previousSlot: previousSlot === null ? null : slotOf(previousSlot),
  };
}
