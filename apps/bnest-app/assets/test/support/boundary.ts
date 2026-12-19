/**
 * The boundary of the test suite's type casts. Each helper below is the one place a cast of its kind is written,
 * and each call site names the type it expects. A wrong type fails the test where the value is used.
 */

/**
 * Stands a partial test double, or a test value the test's own setup defines, in for `T`.
 * @param {unknown} [value] - The double or test value.
 * @returns {T} The same value, as `T`.
 */
export function asDouble<T>(value?: unknown): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the one boundary cast for partial test doubles
  return value as T; // oxlint-disable-line typescript/consistent-type-assertions -- the one boundary cast for partial test doubles
}

/**
 * Types the result of a DOM accessor, which the platform declares as `Element`, as the element the test drives.
 * @param {unknown} value - The DOM accessor's result.
 * @returns {T} The same value, as `T`.
 */
export function asDom<T>(value: unknown): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- DOM accessors return wider types than the elements a test drives
  return value as T; // oxlint-disable-line typescript/consistent-type-assertions -- DOM accessors return wider types than the elements a test drives
}

/**
 * Types the result of `JSON.parse` as the fixture shape the test reads. The fixtures are committed, not generated at run time.
 * @param {string} text - The fixture's JSON text.
 * @returns {T} The parsed fixture.
 */
export function fromJson<T>(text: string): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON.parse returns any; the committed fixture defines the shape
  return JSON.parse(text) as T; // oxlint-disable-line typescript/consistent-type-assertions -- JSON.parse returns any; the committed fixture defines the shape
}

/**
 * Returns a value the test has just arranged, failing the test with `what` when it is missing.
 * @param {T | null | undefined} value - The arranged value.
 * @param {string} what - What the value is, for the failure message.
 * @returns {T} The value.
 */
export function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`expected ${what} to be present`);
  }
  return value;
}
