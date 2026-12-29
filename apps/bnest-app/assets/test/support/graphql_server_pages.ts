import { serverPreview } from "./graphql_server_schema";
import type {
  Member,
  PostOptions,
  QueryRecord,
  SchemaSnapshot,
  SendAttempt,
  SendOutcome,
  ServerMessage,
  WireEvent,
} from "./graphql_server_schema";
import type { SocketServer } from "./graphql_server_socket";

/** The year every fake message is committed in. */
const FIXTURE_YEAR = 2026;

// --- Server ----------------------------------------------------------------
export interface GraphqlServer {
  messages: ServerMessage[];
  sendAttempts: SendAttempt[];
  queries: QueryRecord[];
  /** Every request and every answer, in the order they crossed the wire. */
  wire: WireEvent[];
  rejectedDocuments: string[];
  /** Members whose session logged out, in order. */
  logouts: string[];
  sockets: SocketServer;
  /** Push subscription bindings by member: enabled or not. */
  pushBindings: Map<string, boolean>;
  setSendOutcome: (memberId: string, outcome: SendOutcome) => void;
  /** Answers every held send, in order, with a commit. */
  releaseHeld: () => void;
  /** Fails the next `count` family chat message queries (the catch-ups), as a dropped network does. */
  failQueries: (count: number) => void;
  /** Holds every request until releaseQueries, as a slow network does. */
  holdQueries: () => void;
  releaseQueries: () => void;
  /** How many of a member's sends are being held unanswered. */
  heldFor: (memberId: string) => number;
  /**
   * What `DELETE /logout` does on the server: the session ends, and with it
   * the session's push binding (`Identity.logout`'s subscription revoker).
   */
  logout: (memberId: string) => void;
  /** Answers from `schema` from now on: the rolled-back slot's surface, not this revision's. */
  rollBackTo: (schema: SchemaSnapshot) => void;
  post: (options: PostOptions) => ServerMessage;
  byId: (id: string) => ServerMessage | undefined;
  /** The message a member's send committed as, if it did. */
  committedFor: (
    memberId: string,
    clientMessageId: string,
  ) => ServerMessage | undefined;
  newest: () => ServerMessage | undefined;
  clientFor: (member: Member) => {
    /** `receive` is called with the document text as it reaches the server, before anything else happens to it. */
    request: (
      query: string,
      variables: Readonly<Record<string, unknown>>,
      receive?: (document: string) => void,
    ) => Promise<unknown>;
    connectSocket: (path: string) => Promise<unknown>;
  };
}

/** The server double: its public surface, and the state the module functions below read and write. */
export interface ServerState extends GraphqlServer {
  now: () => number;
  roomSlug: string;
  renderBodyHtml: (body: string) => string | null;
  committedByClientId: Map<string, ServerMessage>;
  outcomes: Map<string, SendOutcome>;
  held: { memberId: string; release: () => void }[];
  queryFailures: number;
  queryHold: { held: number; holding: boolean; release: (() => void)[] };
  schema: SchemaSnapshot;
  nextId: number;
}

export type PageResult =
  | {
      data: { familyChatMessages: null };
      errors: { message: string; extensions: { code: string } }[];
    }
  | {
      data: {
        familyChatMessages: {
          nodes: Record<string, unknown>[];
          hasOlder: boolean;
          hasNewer: boolean;
        };
      };
      errors?: never;
    };

function serverPreviewFor(message: ServerMessage): string {
  // A photo-only message has no text to preview; its quote reads "Photo".
  if (message.body.trim() === "" && (message.attachmentIds?.length ?? 0) > 0) {
    return "Photo";
  }
  return serverPreview(message.body);
}

export function post(
  server: ServerState,
  postOptions: PostOptions,
): ServerMessage {
  const { messages, roomSlug, renderBodyHtml, sockets } = server;
  const {
    body,
    sender,
    senderKind = "user",
    replyToMessageId,
    attachmentIds,
  } = postOptions;
  server.nextId += 1;
  const quoted =
    replyToMessageId === undefined
      ? undefined
      : messages.find((message) => message.id === replyToMessageId);
  const message: ServerMessage = {
    body,
    bodyHtml: renderBodyHtml(body),
    id: String(server.nextId),
    roomSlug,
    senderDisplayName:
      senderKind === "system" ? "System" : (sender?.displayName ?? ""),
    senderId: senderKind === "system" ? "system" : (sender?.id ?? "system"),
    senderKind,
    ...(attachmentIds === undefined ? {} : { attachmentIds }),
    committedAt: new Date(
      Date.UTC(FIXTURE_YEAR, 0, 1, 0, 0, server.nextId),
    ).toISOString(),
    replyTo: quoted
      ? {
          bodyPreview: serverPreviewFor(quoted),
          id: quoted.id,
          senderDisplayName: quoted.senderDisplayName,
          senderKind: quoted.senderKind,
        }
      : null,
  };
  messages.push(message);
  sockets.deliver(roomSlug, message);
  return message;
}

/**
 * The answer to a page request with both cursors, or a limit outside the allowed range.
 * @returns {PageResult} The error result.
 */
export function invalidPageRequest(): PageResult {
  return {
    data: { familyChatMessages: null },
    errors: [
      {
        extensions: { code: "VALIDATION_FAILED" },
        message: "Invalid input.",
      },
    ],
  };
}

/**
 * The page of ordered messages the cursors ask for, and whether older or newer messages exist beyond it.
 * @param {readonly ServerMessage[]} ordered - Every message, oldest first.
 * @param {number} limit - The page size.
 * @param {unknown} beforeId - The older-than cursor, if any.
 * @param {unknown} afterId - The newer-than cursor, if any.
 * @returns {{ nodes: ServerMessage[]; hasOlder: boolean; hasNewer: boolean }} The page and the more-flags.
 */
export function pageWindow(
  ordered: readonly ServerMessage[],
  limit: number,
  beforeId: unknown,
  afterId: unknown,
): { nodes: ServerMessage[]; hasOlder: boolean; hasNewer: boolean } {
  let nodes: ServerMessage[];
  let hasOlder: boolean;
  let hasNewer: boolean;
  if (afterId !== undefined && afterId !== null) {
    const cursor = Number(afterId);
    const newer = ordered.filter((message) => Number(message.id) > cursor);
    nodes = newer.slice(0, limit);
    hasOlder = ordered.some((message) => Number(message.id) < cursor);
    hasNewer = newer.length > limit;
  } else {
    const upTo =
      beforeId === undefined || beforeId === null
        ? ordered
        : ordered.filter((message) => Number(message.id) < Number(beforeId));
    nodes = upTo.slice(Math.max(0, upTo.length - limit));
    hasOlder = upTo.length > limit;
    hasNewer = beforeId !== undefined && beforeId !== null;
  }
  return { hasNewer, hasOlder, nodes };
}
