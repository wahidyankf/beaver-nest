// An in-process stand-in for the Bnest server a Family Chat room talks to:
// the `/api/graphql` endpoint (`request`) and the Absinthe subscription
// socket (`connectSocket`), both handed to the production `initRoom` in
// place of `fetch` and `phoenix`'s `Socket`.
//
// It answers with the server's own contracts rather than with whatever a
// scenario wants to see:
//
// - `familyChatMessages` keeps the cursor contract (ascending nodes,
//   exclusive `beforeId`/`afterId`, `hasOlder`/`hasNewer` from what the
//   cursor excluded);
// - `sendFamilyChatMessage` is idempotent per sender and `clientMessageId`,
//   resolves the quote the way `BnestApp.FamilyChat` does, and publishes the
//   commit to every live subscription;
// - every document is checked against a snapshot of the revision's schema
//   (`REVISION_SCHEMA`), so a document the server would refuse is refused
//   here too;
// - the socket speaks Absinthe's control-topic protocol: join
//   `__absinthe__:control`, push `"doc"`, receive `"subscription:data"` on a
//   channel named after the subscription id -- which is never joined.
//
// A scenario changes the network, never the answer: a member's sends can go
// unanswered (`offline`, a rejected fetch), be rejected with a GraphQL error
// code, or be held open. Everything the room asked for is recorded.
export interface Quote {
  id: string;
  senderKind: string;
  senderDisplayName: string;
  bodyPreview: string;
}

export interface ServerMessage {
  id: string;
  roomSlug: string;
  senderKind: string;
  senderId: string;
  senderDisplayName: string;
  body: string;
  /**
   * The server's `bodyHtml` for this body. Absent (`null`) when the stub has no recorded production
   * rendering for it, which the room must show as plain text (the fallback the field's absence exercises).
   */
  bodyHtml?: string | null;
  attachmentIds?: string[];
  committedAt: string;
  replyTo: Quote | null;
}

export interface Member {
  id: string;
  displayName: string;
}

export type SendOutcome = "commit" | "offline" | "hold" | { code: string };

export interface SendAttempt {
  at: number;
  memberId: string;
  clientMessageId: string;
  body: string;
  attachmentIds: string[];
  replyToMessageId: string | undefined;
  outcome: string;
}

export interface QueryRecord {
  memberId: string;
  operation: string;
  variables: Record<string, unknown>;
  /** The document text as it crossed the wire. */
  document: string;
}

/** One request reaching the server, or its answer leaving it, in order. */
export interface WireEvent extends QueryRecord {
  kind: "request" | "response";
}

export interface PostOptions {
  body: string;
  sender?: Member;
  senderKind?: string;
  attachmentIds?: string[];
  replyToMessageId?: string | undefined;
}

// The quote bound, restated rather than imported from the module under
// proof: this double stands in for `BnestApp.FamilyChat`'s server-side
// truncation, and a double that called the browser's own copy of the rule
// could never disagree with it.
const PREVIEW_BUDGET = 160;

/** The cursor contract's page sizes (`BnestApp.FamilyChat.Domain.Cursor`). */
export const MIN_LIMIT = 1;

export const MAX_LIMIT = 50;

export const DEFAULT_LIMIT = 50;

export function serverPreview(body: string): string {
  const collapsed = body.replaceAll(/\s+/gu, " ").trim();
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const graphemes = [...segmenter.segment(collapsed)];
  if (graphemes.length <= PREVIEW_BUDGET) return collapsed;
  const kept = graphemes
    .slice(0, PREVIEW_BUDGET)
    .map((part) => part.segment)
    .join("");
  return `${kept}…`;
}

// --- Schema snapshot ------------------------------------------------------
//
// The revision's GraphQL surface the room's documents touch, copied from
// `lib/bnest_app_web/schema/types/family_chat_types.ex` and
// `web_push_types.ex` (and the root fields in `schema.ex`).
export type FieldSet = Record<string, string | null>;

const OBJECT_FIELDS: Record<string, FieldSet> = {
  FamilyChatMessage: {
    id: null,
    roomSlug: null,
    senderKind: null,
    senderId: null,
    senderDisplayName: null,
    body: null,
    bodyHtml: null,
    attachmentIds: null,
    committedAt: null,
    replyTo: "FamilyChatMessageQuote",
  },
  FamilyChatMessageQuote: {
    id: null,
    senderKind: null,
    senderDisplayName: null,
    bodyPreview: null,
  },
  FamilyChatMessageConnection: {
    nodes: "FamilyChatMessage",
    hasOlder: null,
    hasNewer: null,
  },
  WebPushConfiguration: { available: null, publicKey: null },
  WebPushSubscription: { enabled: null, expirationTime: null },
};

export interface RootField {
  type: string;
  args: Record<string, string>;
}

export const REVISION_SCHEMA: Record<string, RootField> = {
  familyChatMessages: {
    type: "FamilyChatMessageConnection",
    args: { roomSlug: "String!", beforeId: "ID", afterId: "ID", limit: "Int" },
  },
  sendFamilyChatMessage: {
    type: "FamilyChatMessage",
    args: {
      roomSlug: "String!",
      clientMessageId: "ID!",
      body: "String!",
      replyToMessageId: "ID",
      attachmentIds: "[ID!]",
    },
  },
  familyChatMessageCommitted: {
    type: "FamilyChatMessage",
    args: { roomSlug: "String!" },
  },
  webPushConfiguration: { type: "WebPushConfiguration", args: {} },
  currentWebPushSubscription: { type: "WebPushSubscription", args: {} },
  upsertWebPushSubscription: {
    type: "WebPushSubscription",
    args: { endpoint: "String!", p256dh: "String!", auth: "String!" },
  },
  disableCurrentWebPushSubscription: {
    type: "WebPushSubscription",
    args: {},
  },
};

/** A revision's GraphQL surface: the object types its documents select from, and the root fields they call. */
export interface SchemaSnapshot {
  objects: Record<string, FieldSet>;
  roots: Record<string, RootField>;
}

export const CURRENT_SCHEMA: SchemaSnapshot = {
  objects: OBJECT_FIELDS,
  roots: REVISION_SCHEMA,
};
