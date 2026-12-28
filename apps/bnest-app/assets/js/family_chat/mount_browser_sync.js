// The subscription/catch-up half of `mount_browser.js` (tech-doc 003's
// ordered promotion sequence's real collaborators) -- split into its own
// file purely to stay under this project's max-lines lint budget.
// `mount_browser.js` is the only importer.

import { computeBackoffDelayMs } from "./backoff.js";
import { promoteSlot } from "./reconnect.js";
import {
  familyChatMessagesQuery,
  familyChatMessageCommittedSubscription,
} from "./operations.js";
import { MESSAGE_PAGE_SIZE, messagesPageOf } from "./page_source.js";
import { isRenderableMessage } from "./message_render.js";

/** @typedef {import("./mount_browser.js").MountableRoom} MountableRoom */
/** @typedef {import("./mount_browser.js").SubscriptionClient} SubscriptionClient */

/**
 * The committed message a subscription push carries, when it carries one.
 * @param {unknown} rawResult
 * @returns {import("./real_store.js").RenderableMessage | null}
 */
function committedArrivalOf(rawResult) {
  if (
    typeof rawResult !== "object" ||
    rawResult === null ||
    !("data" in rawResult)
  ) {
    return null;
  }
  const { data } = rawResult;
  if (
    typeof data !== "object" ||
    data === null ||
    !("familyChatMessageCommitted" in data)
  ) {
    return null;
  }
  const message = data.familyChatMessageCommitted;
  return isRenderableMessage(message) ? message : null;
}

/**
 * An arrival the visitor is already looking at (they were at the bottom, so
 * the store just scrolled it into view) is read; one that only lit the "New
 * messages below" indicator is not.
 * @param {MountableRoom} room
 * @param {import("./real_store.js").RenderableMessage} message
 * @returns {Promise<void>}
 */
async function receiveArrival(room, message) {
  await room.store.receiveRemoteMessage(message);
  room.history.noteArrival();
}

/**
 * @param {MountableRoom} room
 * @param {unknown} rawResult
 */
function handleSubscriptionData(room, rawResult) {
  const message = committedArrivalOf(rawResult);
  if (!message) {
    return;
  }
  room.reconnect.setHighestCommittedId(message.id);

  // `watchPendingMessage`'s `onChange` listener (see `mount_browser.js`) is
  // the sole authoritative reconciliation point for our *own* sends (keyed
  // by this send's own mutation response -- tech-doc 008's subscription
  // payload never carries the client-chosen ID, so it cannot be matched
  // here). This handler only ever renders a genuinely new arrival;
  // `hasRendered` also absorbs the rare race where this push beats our own
  // mutation response (see `reconcile`'s matching guard in `real_store.js`
  // for that race).
  if (room.store.hasRendered(message.id ?? "")) {
    return;
  }
  void receiveArrival(room, message);
}

/**
 * How many times the room asks the server for a page it needs to carry on:
 * up to four attempts, waiting 1 s, 2 s, then 4 s (jittered, at most 8.4 s in
 * all) between them, on the room's own clock.
 */
export const INITIAL_LOAD_ATTEMPTS = 4;

/**
 * Runs `task`, and again after a bounded backoff while it rejects -- no
 * network, or a request landing in a Caddy cutover and meeting a non-JSON 5xx.
 * Rejects with the last failure once the attempts run out.
 * @template T - what the task resolves to
 * @param {MountableRoom} room
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
async function retryWithBackoff(room, task) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each attempt waits for the one before it, so retries never overlap
      return await task();
    } catch (error) {
      if (attempt >= INITIAL_LOAD_ATTEMPTS) {
        throw error;
      }
      const delayMs = computeBackoffDelayMs(attempt, room.clock.random);

      // oxlint-disable-next-line eslint/no-await-in-loop -- each attempt waits for the one before it, so retries never overlap
      await new Promise((resolve) => {
        room.clock.setTimer(() => resolve(null), delayMs);
      });
    }
  }
}

/**
 * @param {MountableRoom} room
 * @param {SubscriptionClient} subscriptionClient
 */
export async function subscribeToRoom(room, subscriptionClient) {
  await subscriptionClient.subscribe(
    // Built from the same field list the query and mutation use: a
    // subscription that omitted the quote while the query asked for it
    // would show a reply's quote on reload and not on arrival.
    familyChatMessageCommittedSubscription(),
    { roomSlug: room.roomSlug },
    (rawResult) => handleSubscriptionData(room, rawResult),
  );
}

/**
 * A catch-up node, read only for its server id.
 * @param {unknown} node
 * @returns {node is {id?: string}}
 */
function isIdentifiedNode(node) {
  return (
    typeof node === "object" &&
    node !== null &&
    (!("id" in node) || typeof node.id === "string")
  );
}

/**
 * Real gap-fill query for `reconnect.js`'s catch-up step: every message
 * committed after the last one this room saw, a server-sized page at a
 * time (the server refuses a larger limit outright).
 * @param {MountableRoom} room
 * @param {string | null} afterId
 * @returns {Promise<{id?: string}[]>}
 */
async function fetchMissedMessages(room, afterId) {
  const { request, roomSlug } = room;
  const document = familyChatMessagesQuery();
  /** @type {{id?: string}[]} */
  const missed = [];
  let cursor = afterId;
  for (;;) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each attempt waits for the one before it, so retries never overlap
    const result = await request(document, {
      afterId: cursor ?? undefined,
      limit: MESSAGE_PAGE_SIZE,
      roomSlug,
    });
    const page = messagesPageOf(result.data);
    const nodes = page?.nodes.filter(isIdentifiedNode) ?? [];
    missed.push(...nodes);
    const last = nodes.at(-1)?.id;
    if (!page?.hasNewer || last === undefined) {
      return missed;
    }
    cursor = last;
  }
}

/**
 * Real merge-by-server-ID step: dedupes against whatever is already
 * rendered (including anything the live subscription already delivered
 * while the catch-up query was in flight) before appending the rest.
 * @param {MountableRoom} room
 * @param {unknown[]} rawMessages
 */
export async function mergeMissedMessages(room, rawMessages) {
  await Promise.resolve();
  for (const message of rawMessages.filter((raw) => isRenderableMessage(raw))) {
    room.reconnect.setHighestCommittedId(message.id ?? null);
    if (!room.store.hasRendered(message.id ?? "")) {
      void room.store.receiveRemoteMessage(message);
    }
  }
}

/**
 * @param {MountableRoom} room
 * @param {SubscriptionClient} subscriptionClient
 */
export function bindReconnectCallbacks(room, subscriptionClient) {
  room.reconnect.bindBrowserCallbacks({
    fetchMissed: (afterId) =>
      retryWithBackoff(room, () => fetchMissedMessages(room, afterId)),
    mergeMessages: (rawMessages) => mergeMissedMessages(room, rawMessages),
    // Pausing/resuming the outbox's own drain (not just reconnect's
    // internal flag) is what actually stops a send from racing ahead of
    // the catch-up gap-fill (tech-doc 003).
    onPause: () => room.outbox.pauseDrain(),
    onResume: () => room.outbox.resumeDrain(),
    resubscribe: () => subscribeToRoom(room, subscriptionClient),
  });
}

/**
 * The longest a dropped socket holds the outbox before it reopens. Past it the queue goes out over HTTP, so a socket
 * that never returns cannot strand a message, or hide from the member that their sign-in ended. A reopened socket ends
 * the limit: the replacement's subscribe and catch-up are not capped, so a replacement that never subscribes holds the
 * queue for as long as it does not.
 */
export const RECONNECT_HOLD_MS = 10_000;

/**
 * @param {MountableRoom["reconnect"]} reconnect
 * @param {() => boolean} mayResume
 * @returns {Promise<void>}
 */
async function promoteQuietly(reconnect, mayResume) {
  try {
    await promoteSlot(reconnect, { mayResume });
  } catch {
    // A promotion that gave up has already settled the drain: it resumed it, or left it held by a newer drop, whose
    // own limit or promotion releases it. The next reconnect runs the sequence again, so there is nothing more to do.
  }
}

/**
 * Holds the outbox from the moment the socket drops, and re-runs the ordered promotion sequence once it reopens
 * (Caddy having cut over to a replacement slot, or any transient drop): subscribe first, catch up any gap, merge,
 * only then resume the drain (tech-doc 003). A send goes over HTTP, so without the hold a retry timer can deliver it
 * between the drop and the reopen, ahead of the catch-up.
 * @param {MountableRoom} room
 * @param {SubscriptionClient} subscriptionClient
 */
export function wireSocketRecovery(room, subscriptionClient) {
  // `outage` is set from the first drop until the socket reopens. Every failed attempt in between closes again, and must
  // neither restart the time limit nor hold a queue the limit has released. `newest` numbers the latest drop or reopen:
  // a promotion resumes the queue only while no newer drop or reopen has begun, so an older promotion never releases a
  // queue that a newer drop is holding.
  let outage = false;
  /** @type {unknown} */
  let hold = null;
  let newest = 0;

  subscriptionClient.onDisconnect(() => {
    if (outage) {
      return;
    }
    outage = true;
    newest += 1;
    room.outbox.pauseDrain();
    hold = room.clock.setTimer(() => {
      hold = null;
      room.outbox.resumeDrain();
    }, RECONNECT_HOLD_MS);
  });
  subscriptionClient.onReconnect(() => {
    if (hold !== null) {
      room.clock.clearTimer(hold);
      hold = null;
    }
    outage = false;
    newest += 1;
    const run = newest;
    void promoteQuietly(room.reconnect, () => run === newest);
  });
}

/**
 * Where the room opens is `history.js`'s decision (the newest page, or a
 * window anchored on this member's unread marker); this only has to tell
 * reconnect which committed message the room has caught up to.
 *
 * A failed load is tried again (`retryWithBackoff`) and the room keeps
 * "booting" meanwhile. Nothing is rendered by a failed attempt, so a retry
 * starts clean. Resolves `false` rather than rejecting once the attempts run
 * out, so the caller decides what the member is shown.
 * @param {MountableRoom} room
 * @returns {Promise<boolean>} whether the first page loaded.
 */
export async function loadInitialMessages(room) {
  try {
    const { newestId } = await retryWithBackoff(room, () =>
      room.history.loadInitial(),
    );
    if (newestId !== null) {
      room.reconnect.setHighestCommittedId(newestId);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Fills the gap between the initial load and the live join: every message
 * committed after `afterId`, merged by server ID. It runs only once the join
 * has succeeded, so a message committed from then on arrives by the live feed
 * and is deduplicated against this catch-up.
 * @param {MountableRoom} room
 * @param {string | null} afterId
 * @returns {Promise<boolean>} whether the gap was filled
 */
export async function catchUpAfterJoin(room, afterId) {
  try {
    const missed = await retryWithBackoff(room, () =>
      fetchMissedMessages(room, afterId),
    );
    await mergeMissedMessages(room, missed);
    return true;
  } catch {
    // The caller tells the member the room is behind. The next reconnect's
    // catch-up fills the gap.
    return false;
  }
}

/**
 * Joins the live subscription. Resolves `true` once the join has succeeded.
 * A failed join never blocks the already-loaded room: it is marked ready here,
 * so read and send still work, with no live push until a reconnect joins it.
 * @param {MountableRoom} room
 * @param {HTMLElement} roomElement
 * @param {SubscriptionClient} subscriptionClient
 * @returns {Promise<boolean>} whether the join succeeded
 */
export async function attemptInitialSubscribe(
  room,
  roomElement,
  subscriptionClient,
) {
  try {
    await subscribeToRoom(room, subscriptionClient);
    return true;
  } catch {
    roomElement.dataset["connectionState"] = "ready";
    return false;
  }
}
