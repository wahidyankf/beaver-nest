// JSON read back from files, processes and HTTP answers, checked before any field is read.

// A JSON object, or an array, seen as a record of its fields.
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// The JSON object `text` holds. Any other JSON value fails, naming `what`.
export function parseJsonRecord(
  text: string,
  what: string,
): Record<string, unknown> {
  const value: unknown = JSON.parse(text);
  if (!isRecord(value)) {
    throw new TypeError(`${what} is not a JSON object`);
  }
  return value;
}

// A JSON array, seen as a list of unknown values.
export function isArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

// The JSON object at `key` of `value`. Anything else fails, naming `what`.
export function recordAt(
  value: Readonly<Record<string, unknown>>,
  key: string,
  what: string,
): Record<string, unknown> {
  const field = value[key];
  if (!isRecord(field)) {
    throw new TypeError(`${what} has no ${key} object`);
  }
  return field;
}

// The string at `key` of `value`. Anything else fails, naming `what`.
export function stringAt(
  value: Readonly<Record<string, unknown>>,
  key: string,
  what: string,
): string {
  const field = value[key];
  if (typeof field !== "string") {
    throw new TypeError(`${what} has no ${key} string`);
  }
  return field;
}

// The list at `key` of `value`. Anything else fails, naming `what`.
export function arrayAt(
  value: Readonly<Record<string, unknown>>,
  key: string,
  what: string,
): unknown[] {
  const field = value[key];
  if (!isArray(field)) {
    throw new TypeError(`${what} has no ${key} list`);
  }
  return field;
}

// The rows at `key` of `value`, each a list of column values. Anything else fails, naming `what`.
export function rowsAt(
  value: Readonly<Record<string, unknown>>,
  key: string,
  what: string,
): unknown[][] {
  return arrayAt(value, key, what).map((row: unknown) => {
    if (!isArray(row)) {
      throw new TypeError(`${what} has a ${key} row that is not a list`);
    }
    return row;
  });
}
