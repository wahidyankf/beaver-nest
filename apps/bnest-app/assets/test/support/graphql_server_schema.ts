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
  readonly id: string;
  readonly senderKind: string;
  readonly senderDisplayName: string;
  readonly bodyPreview: string;
}

export interface ServerMessage {
  readonly id: string;
  readonly roomSlug: string;
  readonly senderKind: string;
  readonly senderId: string;
  readonly senderDisplayName: string;
  readonly body: string;
  /**
   * The server's `bodyHtml` for this body. Absent (`null`) when the stub has no recorded production
   * rendering for it, which the room must show as plain text (the fallback the field's absence exercises).
   */
  readonly bodyHtml?: string | null;
  readonly attachmentIds?: readonly string[];
  readonly committedAt: string;
  readonly replyTo: Quote | null;
}

export interface Member {
  readonly id: string;
  readonly displayName: string;
}

export type SendOutcome =
  | "commit"
  | "offline"
  | "hold"
  | { readonly code: string };

export interface SendAttempt {
  readonly at: number;
  readonly memberId: string;
  readonly clientMessageId: string;
  readonly body: string;
  readonly attachmentIds: readonly string[];
  readonly replyToMessageId: string | undefined;
  readonly outcome: string;
}

export interface QueryRecord {
  readonly memberId: string;
  readonly operation: string;
  readonly variables: Readonly<Record<string, unknown>>;
  /** The document text as it crossed the wire. */
  readonly document: string;
}

/** One request reaching the server, or its answer leaving it, in order. */
export interface WireEvent extends QueryRecord {
  kind: "request" | "response";
}

export interface PostOptions {
  readonly body: string;
  readonly sender?: Member;
  readonly senderKind?: string;
  readonly attachmentIds?: readonly string[];
  readonly replyToMessageId?: string | undefined;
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
  if (graphemes.length <= PREVIEW_BUDGET) {
    return collapsed;
  }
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
export type FieldSet = Readonly<Record<string, string | null>>;

const OBJECT_FIELDS: Record<string, FieldSet> = {
  FamilyChatMessage: {
    attachmentIds: null,
    body: null,
    bodyHtml: null,
    committedAt: null,
    id: null,
    replyTo: "FamilyChatMessageQuote",
    roomSlug: null,
    senderDisplayName: null,
    senderId: null,
    senderKind: null,
  },
  FamilyChatMessageConnection: {
    hasNewer: null,
    hasOlder: null,
    nodes: "FamilyChatMessage",
  },
  FamilyChatMessageQuote: {
    bodyPreview: null,
    id: null,
    senderDisplayName: null,
    senderKind: null,
  },
  WebPushConfiguration: { available: null, publicKey: null },
  WebPushSubscription: { enabled: null, expirationTime: null },
};

export interface RootField {
  readonly type: string;
  readonly args: Readonly<Record<string, string>>;
}

export const REVISION_SCHEMA: Record<string, RootField> = {
  currentWebPushSubscription: { args: {}, type: "WebPushSubscription" },
  disableCurrentWebPushSubscription: {
    args: {},
    type: "WebPushSubscription",
  },
  familyChatMessageCommitted: {
    args: { roomSlug: "String!" },
    type: "FamilyChatMessage",
  },
  familyChatMessages: {
    args: { afterId: "ID", beforeId: "ID", limit: "Int", roomSlug: "String!" },
    type: "FamilyChatMessageConnection",
  },
  sendFamilyChatMessage: {
    args: {
      attachmentIds: "[ID!]",
      body: "String!",
      clientMessageId: "ID!",
      replyToMessageId: "ID",
      roomSlug: "String!",
    },
    type: "FamilyChatMessage",
  },
  upsertWebPushSubscription: {
    args: { auth: "String!", endpoint: "String!", p256dh: "String!" },
    type: "WebPushSubscription",
  },
  webPushConfiguration: { args: {}, type: "WebPushConfiguration" },
};

/** A revision's GraphQL surface: the object types its documents select from, and the root fields they call. */
export interface SchemaSnapshot {
  readonly objects: Readonly<Record<string, FieldSet>>;
  readonly roots: Readonly<Record<string, RootField>>;
}

export const CURRENT_SCHEMA: SchemaSnapshot = {
  objects: OBJECT_FIELDS,
  roots: REVISION_SCHEMA,
};
