// Shared namespace storage and small pure utilities for `outbox.js`/
// `outbox_send.js` (split out purely to stay under this project's
// max-lines/max-lines-per-function lint budget -- `outbox.js` is still the
// one file feature code imports from).
//
// State is kept in one module-scoped, namespace-keyed store (namespace =
// `${userId}:${roomSlug}`), which survives across `initRoom` calls within
// the same browser session/process (a live tab, or one Vitest process).
// Cross-reload durability (a real closed/reopened tab) is `hydrateNamespace`
// below's job: `family_chat.js` calls it once per namespace, before
// constructing the outbox, to repopulate this in-memory store from real
// IndexedDB (`persistence_indexeddb.js`) -- see that file and `outbox.js`'s
// own header comment for the write-through half of this design.

export const STATUS = Object.freeze({
  FAILED: "Couldn't send",
  RETRYING: "Retrying in …",
  SENDING: "Sending",
  SENT: "Sent",
  WAITING: "Waiting for connection",
});

/** @type {Map<string, NamespaceRecord>} */
const namespaces = new Map();

/**
 * @typedef {object} NamespaceRecord
 * @property {Map<string, QueuedMessage>} messages
 * @property {boolean} hydrated
 */

/**
 * @typedef {object} QueuedMessage
 * @property {string} clientMessageId
 * @property {string} body
 * @property {string} [replyToMessageId] absent on an ordinary message, and
 *   absent in exactly the same way on a row queued before replies existed --
 *   which is why there is no upgrade path to write.
 * @property {string[]} [attachmentIds] the server photo ids this message
 *   carries, absent on a text-only message (and on a row queued before
 *   photos existed, which reads the same way).
 * @property {Blob[]} [attachmentBlobs] the photo blobs in the same order,
 *   kept so a queued photo message can still show its previews after a
 *   reload.
 * @property {string} status
 * @property {number} attempt
 * @property {number} retryCount
 * @property {number} createdAt
 * @property {number} nextRetryAt
 * @property {unknown} timerHandle
 */

/**
 * @param {string} userId
 * @param {string} roomSlug
 * @returns {string}
 */
export function namespaceKey(userId, roomSlug) {
  return `${userId}:${roomSlug}`;
}

/**
 * @param {string} key
 * @returns {NamespaceRecord}
 */
export function getOrCreateNamespace(key) {
  let record = namespaces.get(key);
  if (!record) {
    record = { hydrated: false, messages: new Map() };
    namespaces.set(key, record);
  }
  return record;
}

/**
 * Loads a namespace's queue from real persistence into the shared in-memory
 * store, exactly once per namespace per process. A second call for the same
 * key (a second `initRoom` within the same tab -- e.g. a LiveView-driven
 * remount) must never re-hydrate: that would silently resurrect a message a
 * live send has already deleted from memory but not yet removed from
 * IndexedDB (deletion there is its own best-effort async write, see
 * `persistence_indexeddb.js`).
 * @param {string} key
 * @param {import("./outbox_send.js").Persistence} persistence
 * @returns {Promise<NamespaceRecord>}
 */
export async function hydrateNamespace(key, persistence) {
  const record = getOrCreateNamespace(key);
  if (record.hydrated) {
    return record;
  }
  record.hydrated = true;

  const rows = await persistence.loadAll(key);
  for (const row of rows) {
    if (!record.messages.has(row.clientMessageId)) {
      record.messages.set(row.clientMessageId, row);
    }
  }
  return record;
}

const HEX_RADIX = 16;

/**
 * The hex digits of each part of a version-4 UUID (RFC 9562): the version
 * digit `4` and the variant digit are written separately, so the third and
 * fourth groups list one digit fewer.
 */
const UUID_DIGITS = Object.freeze({
  clockSeqRest: 3,
  node: 12,
  timeHighRest: 3,
  timeLow: 8,
  timeMid: 4,
});

/** The variant digit is `8`, `9`, `a` or `b`: binary `10xx`. */
const VARIANT_FIRST_DIGIT = 8;
const VARIANT_DIGIT_CHOICES = 4;

/**
 * @param {() => number} random
 * @returns {string}
 */
export function generateClientMessageId(random) {
  const hex = () => Math.floor(random() * HEX_RADIX).toString(HEX_RADIX);
  /**
   * @param {number} length
   * @returns {string}
   */
  const block = (length) => Array.from({ length }, hex).join("");
  const variant = () =>
    (
      VARIANT_FIRST_DIGIT + Math.floor(random() * VARIANT_DIGIT_CHOICES)
    ).toString(HEX_RADIX);
  return `${block(UUID_DIGITS.timeLow)}-${block(UUID_DIGITS.timeMid)}-4${block(UUID_DIGITS.timeHighRest)}-${variant()}${block(UUID_DIGITS.clockSeqRest)}-${block(UUID_DIGITS.node)}`;
}

/**
 * Builds the row a freshly composed message enters the queue as.
 *
 * It lives beside the `QueuedMessage` typedef rather than in `outbox.js`
 * because the row's shape is this module's concern -- and, like the rest of
 * this split, to stay inside the project's max-lines budget.
 * @param {import("./clock.js").Clock} clock
 * @param {string} body
 * @param {import("./outbox_send.js").SendOptions} opts
 * @returns {QueuedMessage}
 */
export function buildQueuedMessage(clock, body, opts) {
  return {
    body,
    clientMessageId: generateClientMessageId(clock.random),
    // Spread in only when there is one: an ordinary message carries no
    // `replyToMessageId` key at all, which is exactly the shape a row queued
    // before replies existed has. The two are indistinguishable by design, so
    // nothing downstream needs to know which it is looking at.
    ...(opts.replyToMessageId === undefined
      ? {}
      : { replyToMessageId: opts.replyToMessageId }),
    ...(opts.attachmentIds === undefined
      ? {}
      : {
          attachmentBlobs: opts.attachmentBlobs ?? [],
          attachmentIds: opts.attachmentIds,
        }),
    attempt: 0,
    createdAt: clock.now(),
    nextRetryAt: 0,
    retryCount: 0,
    status: STATUS.WAITING,
    timerHandle: undefined,
  };
}

/**
 * The queued rows a reopened room re-draws: each message's id, body, and
 * delivery status, with its photo ids and blobs when it carries photos.
 * @param {Map<string, QueuedMessage>} messages
 * @returns {{clientMessageId: string, body: string, status: string, attachmentIds?: string[], attachmentBlobs?: Blob[]}[]}
 */
export function pendingRows(messages) {
  /** @type {{clientMessageId: string, body: string, status: string, attachmentIds?: string[], attachmentBlobs?: Blob[]}[]} */
  const rows = [];
  for (const message of messages.values()) {
    if (message.status === STATUS.SENT) {
      continue;
    }
    /** @type {{clientMessageId: string, body: string, status: string, attachmentIds?: string[], attachmentBlobs?: Blob[]}} */
    const row = {
      body: message.body,
      clientMessageId: message.clientMessageId,
      status: message.status,
    };
    if (message.attachmentIds !== undefined) {
      row.attachmentIds = message.attachmentIds;
      row.attachmentBlobs = message.attachmentBlobs ?? [];
    }
    rows.push(row);
  }
  return rows;
}
