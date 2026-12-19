/**
 * Guards for test code. A test body reads the value it needs, and the check that the value exists lives here, so the
 * test states its expectation without a branch of its own.
 */

/** Returns the value, or throws `message` when the value is missing. */
export function present<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) throw new Error(message);
  return value;
}

/** Returns the value when it is an instance of `type`, or throws `message` otherwise. */
export function instanceOf<T>(
  value: unknown,
  type: abstract new (...args: never[]) => T,
  message: string,
): T {
  if (!(value instanceof type)) throw new TypeError(message);
  return value;
}

/** Returns the value stored under `key`, or an empty string when the record has none. */
export function valueOrEmpty(
  record: Readonly<Record<string, string | undefined>>,
  key: string,
): string {
  return record[key] ?? "";
}

/** Returns the named attribute of `element`, or an empty string when the element has none. */
export function attributeOrEmpty(element: Element, name: string): string {
  return element.getAttribute(name) ?? "";
}

/** Returns the value stored under `key`, or `fallback` when the record has none. */
export function valueOr(
  record: Readonly<Record<string, string | undefined>>,
  key: string,
  fallback: string,
): string {
  return record[key] ?? fallback;
}

/** The arguments of the call at `index` to a fake, or none when it was never called that often. */
export function callArgs(
  fake: { mock: { calls: unknown[][] } },
  index: number,
): unknown[] {
  return fake.mock.calls[index] ?? [];
}
