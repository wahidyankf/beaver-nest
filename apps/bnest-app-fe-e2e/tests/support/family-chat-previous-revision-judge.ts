import { buildSchema, Kind, parse, validate } from "graphql";
import type { DocumentNode } from "graphql";

// The judgement behind the earlier-revision wire in family-chat-previous-revision.ts: what the rolled-back schema
// refuses in one document, and what a live answer to a replayed document gets wrong. Each function is pure, so the
// wire only records what they return.

interface Root {
  readonly kind: string;
  readonly type: string;
  readonly args: Readonly<Record<string, string>>;
}

type Fields = Readonly<Record<string, string | null>>;

export interface Schema {
  readonly objects: Readonly<Record<string, Fields>>;
  readonly roots: Readonly<Record<string, Root>>;
}

/** One replayed document that was refused, with its operation and the reason. */
export interface Refusal {
  readonly operation: string;
  readonly reason: string;
}

/** One document of the frozen previous bundle, with the variables it declares. */
export interface FrozenDocument {
  readonly document: string;
  readonly variables: readonly string[];
}

/** The frozen fixture: the previous bundle's documents and the rolled-back slot's schema. */
export interface PreviousRevisionFixture {
  readonly previousClient: {
    readonly documents: Readonly<Record<string, FrozenDocument>>;
  };
  readonly rolledBackSlot: { readonly schema: Schema };
}

// A Phoenix v2 frame's payload is its fifth element.
const FRAME_PAYLOAD = 4;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Each value of a JSON object read by `entry`; undefined when the value is no object or an entry is unreadable.
function recordOf<Entry>(
  value: unknown,
  entry: (item: unknown) => Entry | undefined,
): Record<string, Entry> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const result: Record<string, Entry> = {};
  for (const [key, item] of Object.entries(value)) {
    const parsed = entry(item);
    if (parsed === undefined) {
      return undefined;
    }
    result[key] = parsed;
  }
  return result;
}

function stringEntry(item: unknown): string | undefined {
  return typeof item === "string" ? item : undefined;
}

function fieldType(item: unknown): string | null | undefined {
  return typeof item === "string" || item === null ? item : undefined;
}

function rootEntry(item: unknown): Root | undefined {
  if (!isRecord(item)) {
    return undefined;
  }
  const { kind, type } = item;
  const args = recordOf(item["args"], stringEntry);
  return typeof kind === "string" &&
    typeof type === "string" &&
    args !== undefined
    ? { args, kind, type }
    : undefined;
}

function documentEntry(item: unknown): FrozenDocument | undefined {
  if (!isRecord(item)) {
    return undefined;
  }
  const { document, variables } = item;
  return typeof document === "string" &&
    Array.isArray(variables) &&
    variables.every((name) => typeof name === "string")
    ? { document, variables: variables.map(String) }
    : undefined;
}

/**
 * Reads the frozen previous-revision fixture, refusing one whose shape the wire cannot use.
 *
 * @param {unknown} value - The parsed fixture JSON.
 * @returns {PreviousRevisionFixture} The fixture's documents and rolled-back schema.
 */
export function previousRevisionFixture(
  value: unknown,
): PreviousRevisionFixture {
  if (
    isRecord(value) &&
    isRecord(value["previousClient"]) &&
    isRecord(value["rolledBackSlot"])
  ) {
    const documents = recordOf(
      value["previousClient"]["documents"],
      documentEntry,
    );
    const { schema } = value["rolledBackSlot"];
    const objects = isRecord(schema)
      ? recordOf(schema["objects"], (fields) => recordOf(fields, fieldType))
      : undefined;
    const roots = isRecord(schema)
      ? recordOf(schema["roots"], rootEntry)
      : undefined;
    if (
      documents !== undefined &&
      objects !== undefined &&
      roots !== undefined
    ) {
      return {
        previousClient: { documents },
        rolledBackSlot: { schema: { objects, roots } },
      };
    }
  }
  throw new Error(
    "the previous-revision fixture does not have the expected shape",
  );
}

const pairs = (record: Fields): string[] =>
  Object.entries(record).map(
    ([n, t]: readonly [string, string | null]) => `${n}: ${t ?? "Scalar"}`,
  );

/**
 * The rolled-back schema as SDL. Untyped scalars are `Scalar`. Object field types are given by name, so their list
 * wrapping is not represented; it does not change the validation of selections. Argument types are passed as written.
 *
 * @param {Schema} schema - The frozen rolled-back schema.
 * @returns {string} The schema as SDL.
 */
function schemaSdl(schema: Schema): string {
  const rootType = (kind: string, name: string): string[] => {
    const fields = Object.entries(schema.roots)
      .filter(([, root]: readonly [string, Root]) => root.kind === kind)
      .map(([field, root]: readonly [string, Root]) => {
        const args = pairs(root.args);
        return `${field}${args.length > 0 ? `(${args.join(", ")})` : ""}: ${root.type}`;
      });
    return fields.length > 0 ? [`type ${name} { ${fields.join(", ")} }`] : [];
  };
  const objects = Object.entries(schema.objects).map(
    ([name, fields]: readonly [string, Fields]) =>
      `type ${name} { ${pairs(fields).join(", ")} }`,
  );
  return [
    "scalar Scalar",
    ...objects,
    ...rootType("query", "Query"),
    ...rootType("mutation", "Mutation"),
    ...rootType("subscription", "Subscription"),
  ].join("\n");
}

/**
 * What the rolled-back schema refuses in one document: graphql-js validation, which also judges each variable's type
 * against the argument it binds to, plus one operation with one root field, and each variable sent declared.
 *
 * @param {string} query - The document as sent.
 * @param {Readonly<Record<string, unknown>>} variables - The variables sent with it.
 * @param {Schema} schema - The frozen rolled-back schema.
 * @returns {string[]} Each reason the schema refuses the document; empty when it accepts it.
 */
export function judgeDocument(
  query: string,
  variables: Readonly<Record<string, unknown>>,
  schema: Schema,
): string[] {
  let document: DocumentNode;
  try {
    document = parse(query);
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
  const operation =
    document.definitions.length === 1 ? document.definitions[0] : undefined;
  if (operation?.kind !== Kind.OPERATION_DEFINITION) {
    return ["one operation only"];
  }
  const roots = operation.selectionSet.selections;
  const [root] = roots;
  if (roots.length !== 1) {
    return [`${roots.length} root fields, not one`];
  }
  if (root?.kind !== Kind.FIELD) {
    return ["the root selection is not a field"];
  }
  const declared = new Set<string>();
  for (const definition of operation.variableDefinitions ?? []) {
    declared.add(definition.variable.name.value);
  }
  const errors: string[] = [];
  for (const [name, value] of Object.entries(variables)) {
    if (value !== undefined && !declared.has(name)) {
      errors.push(`$${name} is sent but not declared`);
    }
  }
  // Graphql-js judges each variable's type against the argument it binds to (VariablesInAllowedPosition).
  const validation = validate(buildSchema(schemaSdl(schema)), document);
  for (const error of validation) {
    errors.push(error.message);
  }
  return errors;
}

/**
 * A Phoenix v2 frame is [join_ref, ref, topic, event, payload]. Undefined when the message is not a JSON array.
 *
 * @param {string | Buffer} message - A socket message.
 * @returns {unknown[] | undefined} The frame's elements, or undefined.
 */
export function parseFrame(message: string | Buffer): unknown[] | undefined {
  try {
    const frame: unknown = JSON.parse(String(message));
    return Array.isArray(frame) ? frame : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What a live HTTP answer to a replayed document gets wrong: a non-OK status, an "errors" key, or no data. It is
 * returned, not thrown, so the Then that reads it fails with the list.
 *
 * @param {boolean} ok - Whether the answer's status is OK.
 * @param {number} status - The answer's HTTP status.
 * @param {string} text - The answer's body.
 * @returns {string[]} Each problem with the answer; empty for a clean answer.
 */
export function liveProblems(
  ok: boolean,
  status: number,
  text: string,
): string[] {
  if (!ok) {
    return [`HTTP ${status}`];
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return ["the body is not JSON"];
  }
  if (typeof body !== "object" || body === null) {
    return ["the body is not an object"];
  }
  if ("errors" in body) {
    return [`errors ${JSON.stringify(body.errors)}`];
  }
  if (
    !("data" in body) ||
    typeof body.data !== "object" ||
    body.data === null
  ) {
    return ["no data"];
  }
  return [];
}

/**
 * The reply to a replayed document's push, when it did not succeed: a status other than "ok", or an "errors" key in
 * the response. `pushed` maps each replayed push's ref on this socket to its operation, so only those replies count.
 *
 * @param {string | Buffer} message - A message from the server.
 * @param {ReadonlyMap<string, string>} pushed - The operation of each replayed push, by ref.
 * @returns {Refusal[]} The refusal the reply carries, if any.
 */
export function replyRefusals(
  message: string | Buffer,
  pushed: ReadonlyMap<string, string>,
): Refusal[] {
  const frame = parseFrame(message);
  if (frame?.[3] !== "phx_reply") {
    return [];
  }
  const operation = pushed.get(String(frame[1]));
  if (operation === undefined) {
    return [];
  }
  const reply = frame[FRAME_PAYLOAD];
  const status = isRecord(reply) ? reply["status"] : undefined;
  const response = isRecord(reply) ? reply["response"] : undefined;
  const errored =
    typeof response === "object" && response !== null && "errors" in response;
  if (status === "ok" && !errored) {
    return [];
  }
  return [
    {
      operation,
      reason: `socket reply ${String(status)} ${JSON.stringify(response)}`,
    },
  ];
}

/**
 * The push of a subscription's result, when the result carries an "errors" key. A message that is not a Phoenix frame,
 * or a frame that is not a subscription push, returns nothing.
 *
 * @param {string | Buffer} message - A message from the server.
 * @returns {string[]} The errors the push carries, if any.
 */
export function subscriptionRefusals(message: string | Buffer): string[] {
  const frame = parseFrame(message);
  if (frame?.[3] !== "subscription:data") {
    return [];
  }
  const push = frame[FRAME_PAYLOAD];
  const result = isRecord(push) ? push["result"] : undefined;
  if (typeof result === "object" && result !== null && "errors" in result) {
    return [`subscription:data errors ${JSON.stringify(result.errors)}`];
  }
  return [];
}
