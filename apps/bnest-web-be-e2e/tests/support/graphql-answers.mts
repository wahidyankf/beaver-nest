import {
  arrayAt,
  isArray,
  isRecord,
} from "../../../../libs/ts-test-support/src/e2e/json-object.mts";

// The GraphQL answers the family chat steps read, checked before any field is used: the envelope of every answer,
// and the message shapes the send, the page query and the subscription select. A malformed answer fails with a
// TypeError that names it. graphql.ts, the HTTP client, re-exports all of it; this module has no Playwright import,
// so its unit test runs under node:test.

export interface GraphQlError {
  readonly message: string;
  readonly extensions?: Readonly<Record<string, unknown>>;
}

// An answer's `data` stays unknown until a reader checks the shape its document selected.
export interface GraphQlResponse<T = unknown> {
  readonly data?: T | null;
  readonly errors?: readonly GraphQlError[];
}

function isGraphQlError(value: unknown): value is GraphQlError {
  if (!isRecord(value)) {
    return false;
  }
  const { extensions, message } = value;
  return (
    typeof message === "string" &&
    (extensions === undefined || isRecord(extensions))
  );
}

/**
 * The envelope of one GraphQL answer: a JSON object whose optional `errors` is a list of messages. Its `data` is
 * kept as the server sent it. Any other shape fails with a TypeError that names it.
 *
 * @param {unknown} value - The decoded JSON body of the answer.
 * @returns {GraphQlResponse} The envelope.
 */
export function graphQlEnvelope(value: unknown): GraphQlResponse {
  if (!isRecord(value) || isArray(value)) {
    throw new TypeError(
      `the GraphQL answer is not a JSON object: ${JSON.stringify(value)}`,
    );
  }
  const { data, errors } = value;
  if (errors === undefined) {
    return data === undefined ? {} : { data };
  }
  if (!isArray(errors)) {
    throw new TypeError(
      `the GraphQL answer's errors are not a list: ${JSON.stringify(errors)}`,
    );
  }
  const checked = errors.map((error) => {
    if (!isGraphQlError(error)) {
      throw new TypeError(
        `a GraphQL error carries no message: ${JSON.stringify(error)}`,
      );
    }
    return error;
  });
  return data === undefined ? { errors: checked } : { data, errors: checked };
}

/**
 * The envelope with its `data` read by `decode`. An answer with no data, or with null data, keeps it.
 *
 * @param {GraphQlResponse} response - The envelope.
 * @param {(data: unknown) => T} decode - The reader of the shape the document selected; it throws on any other.
 * @returns {GraphQlResponse<T>} The envelope with its data read.
 */
export function decodedResponse<T>(
  response: GraphQlResponse,
  decode: (data: unknown) => T,
): GraphQlResponse<T> {
  const { data, errors } = response;
  const decoded =
    data === undefined ? {} : { data: data === null ? null : decode(data) };
  return errors === undefined ? decoded : { ...decoded, errors };
}

/**
 * One field of the answer's `data`, or undefined when the answer holds no data object.
 *
 * @param {GraphQlResponse} response - The envelope.
 * @param {string} name - The field, or the alias, the document selected.
 * @returns {unknown} The field's value, unread.
 */
export function dataField(response: GraphQlResponse, name: string): unknown {
  const { data } = response;
  return isRecord(data) ? data[name] : undefined;
}

export interface FamilyChatMessageQuote {
  readonly id: string;
  readonly senderKind: string;
  readonly senderDisplayName: string;
  readonly bodyPreview: string;
}

export interface FamilyChatMessage {
  readonly id: string;
  readonly roomSlug: string;
  readonly senderKind: string;
  readonly senderId: string;
  readonly senderDisplayName: string;
  readonly body: string;
  /** The server-rendered Markdown of `body` (ADR 003, Decision 2). Selected by the send and the subscription. */
  readonly bodyHtml?: string;
  readonly committedAt: string;
  readonly replyTo: FamilyChatMessageQuote | null;
  /** Selected by the send mutation only, like `bodyHtml`. */
  readonly attachmentIds?: readonly string[];
}

export interface SendFamilyChatMessageResult {
  readonly sendFamilyChatMessage: FamilyChatMessage | null;
}

const quoteStrings = ["id", "senderKind", "senderDisplayName", "bodyPreview"];
const messageStrings = [
  "id",
  "roomSlug",
  "senderKind",
  "senderId",
  "senderDisplayName",
  "body",
  "committedAt",
];

function isFamilyChatMessageQuote(
  value: unknown,
): value is FamilyChatMessageQuote {
  return (
    isRecord(value) &&
    quoteStrings.every((key) => typeof value[key] === "string")
  );
}

/**
 * Whether `value` is a family chat message with the fields the send, the page query and the subscription select.
 *
 * @param {unknown} value - A decoded JSON value.
 * @returns {boolean} Whether it is such a message.
 */
export function isFamilyChatMessage(
  value: unknown,
): value is FamilyChatMessage {
  if (!isRecord(value)) {
    return false;
  }
  const { attachmentIds, bodyHtml, replyTo } = value;
  return (
    messageStrings.every((key) => typeof value[key] === "string") &&
    (bodyHtml === undefined || typeof bodyHtml === "string") &&
    (attachmentIds === undefined ||
      (isArray(attachmentIds) &&
        attachmentIds.every((id) => typeof id === "string"))) &&
    (replyTo === null || isFamilyChatMessageQuote(replyTo))
  );
}

/**
 * The `data` of a `sendFamilyChatMessage` answer. A refused send answers null; any other shape fails.
 *
 * @param {unknown} data - The answer's data.
 * @returns {SendFamilyChatMessageResult} The sent message, or null.
 */
export function sendFamilyChatMessageResultOf(
  data: unknown,
): SendFamilyChatMessageResult {
  const message = isRecord(data) ? data["sendFamilyChatMessage"] : undefined;
  if (message === null) {
    return { sendFamilyChatMessage: null };
  }
  if (!isFamilyChatMessage(message)) {
    throw new TypeError(
      `the send answered no family chat message: ${JSON.stringify(data)}`,
    );
  }
  return { sendFamilyChatMessage: message };
}

/**
 * The message a family chat subscription event carries. Any other event fails.
 *
 * @param {unknown} event - One event the page's socket received.
 * @returns {FamilyChatMessage} The committed message.
 */
export function committedMessageOf(event: unknown): FamilyChatMessage {
  const result = isRecord(event) ? event["result"] : undefined;
  const data = isRecord(result) ? result["data"] : undefined;
  const message = isRecord(data)
    ? data["familyChatMessageCommitted"]
    : undefined;
  if (!isFamilyChatMessage(message)) {
    throw new TypeError(
      `a subscription event carries no committed family chat message: ${JSON.stringify(event)}`,
    );
  }
  return message;
}

export interface FamilyChatMessagesResult {
  readonly familyChatMessages: {
    readonly nodes: readonly FamilyChatMessage[];
    readonly hasOlder: boolean;
    readonly hasNewer: boolean;
  } | null;
}

/**
 * The `data` of a `familyChatMessages` page query that selected every message field but `bodyHtml` and
 * `attachmentIds`. A page the server refused answers null; any other shape fails.
 *
 * @param {unknown} data - The answer's data.
 * @returns {FamilyChatMessagesResult} The page, or null.
 */
export function familyChatMessagesResultOf(
  data: unknown,
): FamilyChatMessagesResult {
  const page = isRecord(data) ? data["familyChatMessages"] : undefined;
  if (page === null) {
    return { familyChatMessages: null };
  }
  if (!isRecord(page)) {
    throw new TypeError(
      `the answer holds no family chat message page: ${JSON.stringify(data)}`,
    );
  }
  const { hasNewer, hasOlder } = page;
  if (typeof hasNewer !== "boolean" || typeof hasOlder !== "boolean") {
    throw new TypeError(
      "the family chat message page has no hasOlder or hasNewer flag",
    );
  }
  const nodes = arrayAt(page, "nodes", "the family chat message page").map(
    (node) => {
      if (!isFamilyChatMessage(node)) {
        throw new TypeError(
          `a family chat message page node is not a message: ${JSON.stringify(node)}`,
        );
      }
      return node;
    },
  );
  return { familyChatMessages: { hasNewer, hasOlder, nodes } };
}

/**
 * The nodes of a `familyChatMessages` answer whose document selected only some message fields, each unread. An answer
 * with no data has none; a malformed page fails.
 *
 * @param {GraphQlResponse} response - The envelope.
 * @returns {readonly Readonly<Record<string, unknown>>[]} The page's nodes.
 */
export function selectedPageNodes(
  response: GraphQlResponse,
): readonly Readonly<Record<string, unknown>>[] {
  if (response.data === undefined || response.data === null) {
    return [];
  }
  const page = dataField(response, "familyChatMessages");
  if (!isRecord(page)) {
    throw new TypeError(
      `the answer holds no family chat message page: ${JSON.stringify(response.data)}`,
    );
  }
  return arrayAt(page, "nodes", "the family chat message page").map((node) => {
    if (!isRecord(node)) {
      throw new TypeError(
        `a family chat message page node is not an object: ${JSON.stringify(node)}`,
      );
    }
    return node;
  });
}
