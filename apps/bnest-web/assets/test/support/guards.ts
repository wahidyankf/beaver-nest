/**
 * Guards for test code. A test body reads the value it needs, and the check that the value exists lives here, so the
 * test states its expectation without a branch of its own.
 */

/**
 * Returns the value, or throws `message` when the value is missing.
 * @param {T | null | undefined} value - The value to check.
 * @param {string} message - The failure message.
 * @returns {T} The value.
 */
export function present<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) {
    throw new Error(message);
  }
  return value;
}

/**
 * Returns the value when it is an instance of `type`, or throws `message` otherwise.
 * @param {unknown} value - The value to check.
 * @param {abstract new (...args: never[]) => T} type - The expected class.
 * @param {string} message - The failure message.
 * @returns {T} The value, as `T`.
 */
export function instanceOf<T>(
  value: unknown,
  type: abstract new (...args: never[]) => T,
  message: string,
): T {
  if (!(value instanceof type)) {
    throw new TypeError(message);
  }
  return value;
}

/**
 * Returns the value stored under `key`, or an empty string when the record has none.
 * @param {Readonly<Record<string, string | undefined>>} record - The record to read.
 * @param {string} key - The key to read.
 * @returns {string} The value, or an empty string.
 */
export function valueOrEmpty(
  record: Readonly<Record<string, string | undefined>>,
  key: string,
): string {
  return record[key] ?? "";
}

/**
 * Returns the named attribute of `element`, or an empty string when the element has none.
 * @param {Element} element - The element to read.
 * @param {string} name - The attribute name.
 * @returns {string} The value, or an empty string.
 */
export function attributeOrEmpty(element: Element, name: string): string {
  return element.getAttribute(name) ?? "";
}

/**
 * Returns the value stored under `key`, or `fallback` when the record has none.
 * @param {Readonly<Record<string, string | undefined>>} record - The record to read.
 * @param {string} key - The key to read.
 * @param {string} fallback - The value to use when the key is missing.
 * @returns {string} The value, or the fallback.
 */
export function valueOr(
  record: Readonly<Record<string, string | undefined>>,
  key: string,
  fallback: string,
): string {
  return record[key] ?? fallback;
}

/**
 * The arguments of the call at `index` to a fake, or none when it was never called that often.
 * @param {Readonly<{ mock: Readonly<{ calls: readonly (readonly unknown[])[] }> }>} fake - The mock function.
 * @param {number} index - The call index, from 0.
 * @returns {readonly unknown[]} The call's arguments.
 */
export function callArgs(
  fake: Readonly<{
    mock: Readonly<{ calls: readonly (readonly unknown[])[] }>;
  }>,
  index: number,
): readonly unknown[] {
  return fake.mock.calls[index] ?? [];
}
