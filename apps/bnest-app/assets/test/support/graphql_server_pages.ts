import {
  type Member,
  type PostOptions,
  type QueryRecord,
  type SchemaSnapshot,
  type SendAttempt,
  type SendOutcome,
  type ServerMessage,
  type WireEvent,
  serverPreview,
} from "./graphql_server_schema";
import { type SocketServer } from "./graphql_server_socket";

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
      variables: Record<string, unknown>,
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
  if (message.body.trim() === "" && (message.attachmentIds?.length ?? 0) > 0)
    return "Photo";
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
    id: String(server.nextId),
    roomSlug,
    senderKind,
    senderId: senderKind === "system" ? "system" : (sender?.id ?? "system"),
    senderDisplayName:
      senderKind === "system" ? "System" : (sender?.displayName ?? ""),
    body,
    bodyHtml: renderBodyHtml(body),
    ...(attachmentIds === undefined ? {} : { attachmentIds }),
    committedAt: new Date(
      Date.UTC(2026, 0, 1, 0, 0, server.nextId),
    ).toISOString(),
    replyTo: quoted
      ? {
          id: quoted.id,
          senderKind: quoted.senderKind,
          senderDisplayName: quoted.senderDisplayName,
          bodyPreview: serverPreviewFor(quoted),
        }
      : null,
  };
  messages.push(message);
  sockets.deliver(roomSlug, message);
  return message;
}

/** The answer to a page request with both cursors, or a limit outside the allowed range. */
export function invalidPageRequest(): PageResult {
  return {
    data: { familyChatMessages: null },
    errors: [
      {
        message: "Invalid input.",
        extensions: { code: "VALIDATION_FAILED" },
      },
    ],
  };
}

/** The page of ordered messages the cursors ask for, and whether older or newer messages exist beyond it. */
export function pageWindow(
  ordered: ServerMessage[],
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
  return { nodes, hasOlder, hasNewer };
}
