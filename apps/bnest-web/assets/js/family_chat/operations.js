// One source of truth for every GraphQL operation document the Family Chat
// browser code sends (tech-doc 008's exact contract). Every module that
// needs to query/mutate/subscribe imports its document from here instead of
// inlining its own copy (this plan's REFACTOR requirement) -- a schema
// change only ever needs one edit.

export const ROOM_FIELDS = `
  id
  slug
  name
  roomKind
  memberPostingEnabled
`;

export const MESSAGE_FIELDS_BASE = `
  id
  roomSlug
  senderKind
  senderId
  senderDisplayName
  body
  bodyHtml
  attachmentIds
  committedAt
`;

// The same field list without the attachment ids, for a slot rolled back
// to a schema that predates photos: asking that slot for the field refuses
// the whole document, so the transport falls back to this shape (and a
// photo message against such a slot fails visibly instead of going out
// text-only).
export const MESSAGE_FIELDS_WITHOUT_ATTACHMENTS = `
  id
  roomSlug
  senderKind
  senderId
  senderDisplayName
  body
  bodyHtml
  committedAt
`;

// A flat quote, and only ever one level of it: `familyChatMessageQuote` is a
// distinct object type with no reply field, so asking for a quote's quote is
// a document error rather than an empty result.
export const REPLY_FIELDS = `
  replyTo { id senderKind senderDisplayName bodyPreview }
`;

/**
 * The one message field list every document shares. Replies always ship,
 * so there is no state in which the browser asks for a field it will not
 * render, or renders a quote it did not ask for.
 * @param {boolean} [includeAttachments] - false only for a rolled-back slot that predates photos
 * @returns {string}
 */
export function messageFields(includeAttachments = true) {
  const base = includeAttachments
    ? MESSAGE_FIELDS_BASE
    : MESSAGE_FIELDS_WITHOUT_ATTACHMENTS;
  return `${base}${REPLY_FIELDS}`;
}

export const FAMILY_CHAT_ROOM_QUERY = `
  query FamilyChatRoom($slug: String!) {
    familyChatRoom(slug: $slug) { ${ROOM_FIELDS} }
  }
`;

/**
 * Query, mutation, and subscription are all built from `messageFields`, and
 * must stay in step. A subscription that omitted `replyTo` while the query
 * included it would produce a room where a reply's quote appears on reload
 * and not on arrival.
 * @returns {string}
 */
export function familyChatMessagesQuery() {
  return `
  query FamilyChatMessages($roomSlug: String!, $beforeId: ID, $afterId: ID, $limit: Int) {
    familyChatMessages(roomSlug: $roomSlug, beforeId: $beforeId, afterId: $afterId, limit: $limit) {
      nodes { ${messageFields()} }
      hasOlder
      hasNewer
    }
  }
`;
}

/**
 * @param {boolean} [includeAttachments] - false only for a rolled-back slot that predates photos
 * @returns {string}
 */
export function sendFamilyChatMessageMutation(includeAttachments = true) {
  if (!includeAttachments) {
    return `
  mutation SendFamilyChatMessage($roomSlug: String!, $clientMessageId: ID!, $body: String!, $replyToMessageId: ID) {
    sendFamilyChatMessage(
      roomSlug: $roomSlug
      clientMessageId: $clientMessageId
      body: $body
      replyToMessageId: $replyToMessageId
    ) { ${messageFields(false)} }
  }
`;
  }
  return `
  mutation SendFamilyChatMessage($roomSlug: String!, $clientMessageId: ID!, $body: String!, $replyToMessageId: ID, $attachmentIds: [ID!]) {
    sendFamilyChatMessage(
      roomSlug: $roomSlug
      clientMessageId: $clientMessageId
      body: $body
      replyToMessageId: $replyToMessageId
      attachmentIds: $attachmentIds
    ) { ${messageFields()} }
  }
`;
}

export function familyChatMessageCommittedSubscription() {
  return `
  subscription FamilyChatMessageCommitted($roomSlug: String!) {
    familyChatMessageCommitted(roomSlug: $roomSlug) { ${messageFields()} }
  }
`;
}

export const WEB_PUSH_CONFIGURATION_QUERY = `
  query WebPushConfiguration {
    webPushConfiguration { available publicKey }
  }
`;

export const CURRENT_WEB_PUSH_SUBSCRIPTION_QUERY = `
  query CurrentWebPushSubscription {
    currentWebPushSubscription { enabled expirationTime }
  }
`;

export const UPSERT_WEB_PUSH_SUBSCRIPTION_MUTATION = `
  mutation UpsertWebPushSubscription($endpoint: String!, $p256dh: String!, $auth: String!) {
    upsertWebPushSubscription(endpoint: $endpoint, p256dh: $p256dh, auth: $auth) {
      enabled
      expirationTime
    }
  }
`;

export const DISABLE_CURRENT_WEB_PUSH_SUBSCRIPTION_MUTATION = `
  mutation DisableCurrentWebPushSubscription {
    disableCurrentWebPushSubscription { enabled expirationTime }
  }
`;

// Non-retryable per tech-doc 008's error matrix: the same input/room/session
// would fail again without a real state change, so the outbox must not
// spend an automatic retry budget on it. Every other code (including no
// code at all, e.g. a network-level rejection) is retryable.
export const NON_RETRYABLE_CODES = new Set([
  "VALIDATION_FAILED",
  "ROOM_NOT_FOUND",
  "FORBIDDEN",
  "CSRF_REJECTED",
]);
