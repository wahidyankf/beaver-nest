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
import { compareMessageIds } from "./real_store.js";

/** @typedef {import("./mount_browser.js").MountableRoom} MountableRoom */
/** @typedef {import("./mount_browser.js").SubscriptionClient} SubscriptionClient */

// The room's link to the server, kept per room. `cursor` is the newest committed id that every message up to it is held,
// or known not to be needed. `gapOpen` is set once the live feed can deliver, and cleared only when a fetch has covered
// everything after the cursor, so a message committed before the feed opened is never skipped. The two `*Down` flags
// drive the offline banner.

/**
 * @typedef {object} LinkState
 * @property {HTMLElement | null} banner
 * @property {boolean} catchUpDown
 * @property {string | null} cursor
 * @property {number} epoch - the gap generation; each opened gap is a new one
 * @property {boolean} gapOpen
 * @property {boolean} joinDown
 * @property {{unsubscribe: () => void} | null} liveSubscription - the subscription the latest successful join opened
 * @property {boolean} loaded
 * @property {unknown} retryTimer - the join retry that is waiting, if one is
 */

/** @type {WeakMap<object, LinkState>} */
const linkStates = new WeakMap();

/**
 * @param {MountableRoom} room
 * @returns {LinkState}
 */
function linkOf(room) {
  const known = linkStates.get(room);
  if (known) {
    return known;
  }
  /** @type {LinkState} */
  const fresh = {
    banner: null,
    catchUpDown: false,
    cursor: null,
    epoch: 0,
    gapOpen: false,
    joinDown: false,
    liveSubscription: null,
    loaded: false,
    retryTimer: null,
  };
  linkStates.set(room, fresh);
  return fresh;
}

/**
 * Whether a catch-up started in `epoch` still answers for the gap the room has open: only then may its failure show the
 * member that the room is behind.
 * @param {MountableRoom} room
 * @param {number} epoch
 * @returns {boolean}
 */
function behindFor(room, epoch) {
  const link = linkOf(room);
  return link.epoch === epoch && link.gapOpen;
}

/**
 * Cancels the join retry that is waiting, if one is: a join that succeeds, or a newer retry, replaces it.
 * @param {MountableRoom} room
 */
function cancelJoinRetry(room) {
  const link = linkOf(room);
  if (link.retryTimer !== null) {
    room.clock.clearTimer(link.retryTimer);
    link.retryTimer = null;
  }
}

/**
 * Keeps the subscription a successful join opened, and cancels the one it replaces: a room holds one live subscription.
 * @param {MountableRoom} room
 * @param {{unsubscribe: () => void} | undefined} subscription
 */
function replaceLiveSubscription(room, subscription) {
  const link = linkOf(room);
  const previous = link.liveSubscription;
  link.liveSubscription = subscription ?? null;
  previous?.unsubscribe();
}

/** @returns {boolean} whether the browser says the device is offline */
function navigatorOffline() {
  return (
    typeof navigator !== "undefined" &&
    "onLine" in navigator &&
    !navigator.onLine
  );
}

/**
 * Shows the offline banner while the live feed is down, a catch-up has failed, or the device is offline; hides it
 * otherwise.
 * @param {MountableRoom} room
 */
export function refreshBanner(room) {
  const link = linkOf(room);
  if (link.banner) {
    link.banner.hidden = !(
      link.joinDown ||
      link.catchUpDown ||
      navigatorOffline()
    );
  }
}

/**
 * The id a catch-up asks the server for everything after: the cursor, which only the server's answers move (see
 * `advanceCursor`). A message the member sent over HTTP never moves it, so it cannot skip a message another member sent.
 * @param {MountableRoom} room
 * @returns {string | null}
 */
export function resumeCursorOf(room) {
  return linkOf(room).cursor;
}

/**
 * The live feed can deliver from now on, so a gap opens: the room is not caught up until a fetch covers everything after the
 * cursor. Each opening is a new generation, so a catch-up started for an older gap cannot close this one.
 * @param {MountableRoom} room
 */
export function openGap(room) {
  const link = linkOf(room);
  link.epoch += 1;
  link.gapOpen = true;
}

/** @type {WeakMap<object, number>} the gap generation each fetched batch was started for */
const epochOfBatch = new WeakMap();

/**
 * Moves the cursor forward to `id`, never back. Only ids the server answered with may move it.
 * @param {LinkState} link
 * @param {string | null} id
 */
function advanceCursor(link, id) {
  if (id === null) {
    return;
  }
  if (link.cursor === null || compareMessageIds(id, link.cursor) > 0) {
    link.cursor = id;
  }
}

/**
 * A commit the live feed delivers moves the cursor, once no gap is open: the feed delivers in order, so the room holds
 * everything up to it. While a gap is open the catch-up decides where the cursor goes.
 * @param {MountableRoom} room
 * @param {string | null} id
 */
function advanceCursorFromFeed(room, id) {
  const link = linkOf(room);
  if (!link.gapOpen) {
    advanceCursor(link, id);
  }
}

/**
 * The room holds every message up to `id`: the newest message of a page the server answered, or of a window the member
 * reached. The gap, if any, is left for its own catch-up to close.
 * @param {MountableRoom} room
 * @param {string | null} id
 */
export function settleCursorAtNewest(room, id) {
  advanceCursor(linkOf(room), id);
}

/**
 * A fetch covered the gap it was started for: the room holds everything up to its last message, and the outage it showed
 * is over. A fetch that finishes after a newer gap opened leaves that gap to its own catch-up.
 * @param {MountableRoom} room
 * @param {string | null} lastId - the newest message the fetch brought, or null when it brought none
 * @param {number} epoch - the gap generation the fetch was started for
 */
function closeGap(room, lastId, epoch) {
  const link = linkOf(room);
  if (link.epoch !== epoch) {
    return;
  }
  advanceCursor(link, lastId);
  link.gapOpen = false;
  link.catchUpDown = false;
  refreshBanner(room);
}

/**
 * @param {MountableRoom} room
 */
function markCatchUpDown(room) {
  linkOf(room).catchUpDown = true;
  refreshBanner(room);
}

/**
 * @param {MountableRoom} room
 * @param {boolean} down
 */
export function setJoinDown(room, down) {
  linkOf(room).joinDown = down;
  refreshBanner(room);
}

/**
 * Names the element the banner is shown in, and shows it if the room is already in an outage.
 * @param {MountableRoom} room
 * @param {HTMLElement} banner
 */
export function bindBanner(room, banner) {
  linkOf(room).banner = banner;
  refreshBanner(room);
}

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
  // `watchPendingMessage`'s `onChange` listener (see `mount_browser.js`) is
  // the sole authoritative reconciliation point for our *own* sends (keyed
  // by this send's own mutation response -- tech-doc 008's subscription
  // payload never carries the client-chosen ID, so it cannot be matched
  // here). This handler only ever renders a genuinely new arrival;
  // `hasRendered` also absorbs the rare race where this push beats our own
  // mutation response (see `reconcile`'s matching guard in `real_store.js`
  // for that race).
  advanceCursorFromFeed(room, message.id ?? null);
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
 * @returns {Promise<{unsubscribe: () => void} | undefined>} the subscription, so a stale one can be cancelled
 */
export async function subscribeToRoom(room, subscriptionClient) {
  const subscription = await subscriptionClient.subscribe(
    // Built from the same field list the query and mutation use: a
    // subscription that omitted the quote while the query asked for it
    // would show a reply's quote on reload and not on arrival.
    familyChatMessageCommittedSubscription(),
    { roomSlug: room.roomSlug },
    (rawResult) => handleSubscriptionData(room, rawResult),
  );
  return subscription;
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
 * Renders each message the room does not show yet, one after another in the order the server listed them.
 * @param {MountableRoom} room
 * @param {import("./real_store.js").RenderableMessage[]} messages
 * @returns {Promise<void>}
 */
async function renderInOrder(room, messages) {
  const [message, ...rest] = messages;
  if (message === undefined) {
    return;
  }
  if (!room.store.hasRendered(message.id ?? "")) {
    await room.store.receiveRemoteMessage(message);
  }
  return renderInOrder(room, rest);
}

/**
 * Renders a fetched batch in server order, then closes the gap the fetch covered.
 * @param {MountableRoom} room
 * @param {unknown[]} rawMessages
 * @param {number} epoch - the gap generation the fetch was started for
 */
async function mergeBatch(room, rawMessages, epoch) {
  const messages = rawMessages.filter((raw) => isRenderableMessage(raw));
  await renderInOrder(room, messages);
  closeGap(room, messages.at(-1)?.id ?? null, epoch);
}

/**
 * Real merge-by-server-ID step: renders each fetched message the room does not show yet, in server-id order, then
 * closes the gap the fetch covered. Rows are awaited one at a time, so they land in the order the server listed them.
 * @param {MountableRoom} room
 * @param {unknown[]} rawMessages
 */
export async function mergeMissedMessages(room, rawMessages) {
  await mergeBatch(
    room,
    rawMessages,
    epochOfBatch.get(rawMessages) ?? linkOf(room).epoch,
  );
}

/**
 * The catch-up a reconnect runs: every message after `afterId`, a page at a time. A window that stops short of the
 * newest message loads its newer pages when the member reaches the bottom, so nothing is fetched into it here.
 * @param {MountableRoom} room
 * @param {string | null} afterId
 * @returns {Promise<unknown[]>}
 */
async function fetchGapPages(room, afterId) {
  if (room.store.hasNewer()) {
    return [];
  }
  const { epoch } = linkOf(room);
  try {
    const missed = await retryWithBackoff(room, () =>
      fetchMissedMessages(room, afterId),
    );
    epochOfBatch.set(missed, epoch);
    if (missed.length === 0) {
      closeGap(room, null, epoch);
    }
    return missed;
  } catch (error) {
    if (behindFor(room, epoch)) {
      markCatchUpDown(room);
    }
    throw error;
  }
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
    room.reconnect.setHighestCommittedId(resumeCursorOf(room));
    void promoteQuietly(room.reconnect, () => run === newest);
  });
}

/**
 * Where the room opens is `history.js`'s decision (the newest page, or a
 * window anchored on this member's unread marker); this only has to tell
 * the link which page the room opened with.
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
    advanceCursor(linkOf(room), newestId);
    linkOf(room).loaded = true;
    return true;
  } catch {
    markCatchUpDown(room);
    return false;
  }
}

/**
 * One catch-up of the open gap. A failure is retried on a growing delay: the banner says the room is behind, so the room
 * keeps trying instead of waiting for the next reconnect.
 * @param {MountableRoom} room
 * @param {number} attemptNumber - the 1-based attempt this is
 * @returns {Promise<void>}
 */
async function catchUpAttempt(room, attemptNumber) {
  const link = linkOf(room);
  if (!link.loaded || !link.gapOpen || room.store.hasNewer()) {
    return;
  }
  const { epoch } = link;
  try {
    const missed = await retryWithBackoff(room, () =>
      fetchMissedMessages(room, resumeCursorOf(room)),
    );
    await mergeBatch(room, missed, epoch);
  } catch {
    // The banner tells the member the room is behind; the next try runs after a delay that grows with each failure.
    if (behindFor(room, epoch)) {
      markCatchUpDown(room);
      room.clock.setTimer(
        () => {
          void catchUpAttempt(room, attemptNumber + 1);
        },
        computeBackoffDelayMs(attemptNumber, room.clock.random),
      );
    }
  }
}

/**
 * The catch-up after a successful join: it fills what the room missed before the feed opened, from the cursor the room
 * held at the join. It skips a window that stops short of the newest message, and a room whose first load gave up.
 * @param {MountableRoom} room
 * @returns {Promise<void>}
 */
export function catchUpAfterJoin(room) {
  return catchUpAttempt(room, 1);
}

/**
 * The member reached the bottom of the window. A window that stops short of the newest message loads its next page,
 * and once that page reaches the newest message the room holds everything up to it.
 * @param {MountableRoom} room
 * @returns {Promise<void>}
 */
export async function reachedBottom(room) {
  const wasShort = room.store.hasNewer();
  const newest = await room.history.reportScrolledToBottom();
  if (!wasShort || room.store.hasNewer()) {
    return;
  }
  settleCursorAtNewest(room, newest);
  if (linkOf(room).gapOpen) {
    await catchUpAfterJoin(room);
  }
}

/**
 * The member asked for the newest page. It is contiguous, so the room holds everything up to its newest message.
 * @param {MountableRoom} room
 * @returns {Promise<void>}
 */
export async function jumpToNewest(room) {
  const { newestId } = await room.history.jumpToLatest();
  settleCursorAtNewest(room, newestId);
  if (linkOf(room).gapOpen) {
    await catchUpAfterJoin(room);
  }
}

/**
 * How long one join attempt may take before the room counts it as failed. A join that never settles must not hold the
 * room: it is marked ready, and joined again.
 */
export const JOIN_TIMEOUT_MS = 10_000;

/**
 * @param {MountableRoom} room
 * @param {SubscriptionClient} subscriptionClient
 * @param {{abandoned: boolean}} attempt - set once the attempt has timed out
 * @returns {Promise<boolean>}
 */
async function joinOutcome(room, subscriptionClient, attempt) {
  try {
    const subscription = await subscribeToRoom(room, subscriptionClient);
    if (attempt.abandoned) {
      // The attempt timed out before this join answered, and the room has joined again since: cancel this subscription
      // rather than leave it open beside the live one.
      subscription?.unsubscribe();
      return false;
    }
    replaceLiveSubscription(room, subscription);
    openGap(room);
    return true;
  } catch {
    return false;
  }
}

/**
 * Makes one bounded attempt to join the live subscription. It resolves true once the join succeeds, and false when the
 * join fails or does not settle within JOIN_TIMEOUT_MS on the room's own clock. It never marks the room ready: the
 * caller does, so the room is ready after its first attempt either way.
 * @param {MountableRoom} room
 * @param {SubscriptionClient} subscriptionClient
 * @returns {Promise<boolean>} whether the join succeeded
 */
export async function attemptInitialSubscribe(room, subscriptionClient) {
  /** @type {{abandoned: boolean}} */
  const attempt = { abandoned: false };
  /** @type {unknown} */
  let timer = null;
  /** @type {Promise<boolean>} */
  const deadline = new Promise((resolve) => {
    timer = room.clock.setTimer(() => resolve(false), JOIN_TIMEOUT_MS);
  });
  const joined = await Promise.race([
    joinOutcome(room, subscriptionClient, attempt),
    deadline,
  ]);
  room.clock.clearTimer(timer);
  // A timed-out attempt is abandoned: whatever its join answers later is cancelled, so no second subscription stays open.
  attempt.abandoned = !joined;
  return joined;
}

/**
 * Records the outcome of one join attempt: a success catches the room up. Returns whether the join succeeded, so the
 * caller can schedule the next attempt when it did not.
 * @param {MountableRoom} room
 * @param {boolean} joined
 * @returns {boolean}
 */
export function continueAfterJoin(room, joined) {
  setJoinDown(room, !joined);
  if (joined) {
    cancelJoinRetry(room);
    void catchUpAfterJoin(room);
  }
  return joined;
}

/**
 * Joins again after a delay that grows with each failed attempt (computeBackoffDelayMs: 1 s, 2 s, 4 s and so on, up to
 * 60 s, jittered), until one attempt succeeds.
 * @param {MountableRoom} room
 * @param {SubscriptionClient} subscriptionClient
 * @param {number} attemptNumber - the 1-based number of the retry this schedules
 */
export function scheduleJoinRetry(room, subscriptionClient, attemptNumber) {
  // One retry waits at a time: a newer one replaces the retry that was waiting.
  cancelJoinRetry(room);
  const link = linkOf(room);
  link.retryTimer = room.clock.setTimer(
    () => {
      link.retryTimer = null;
      void (async () => {
        const joined = await attemptInitialSubscribe(room, subscriptionClient);
        if (!continueAfterJoin(room, joined)) {
          scheduleJoinRetry(room, subscriptionClient, attemptNumber + 1);
        }
      })();
    },
    computeBackoffDelayMs(attemptNumber, room.clock.random),
  );
}

/**
 * @param {MountableRoom} room
 * @param {SubscriptionClient} subscriptionClient
 */
export function bindReconnectCallbacks(room, subscriptionClient) {
  room.reconnect.bindBrowserCallbacks({
    fetchMissed: (afterId) => fetchGapPages(room, afterId),
    mergeMessages: (rawMessages) => mergeMissedMessages(room, rawMessages),
    // Pausing/resuming the outbox's own drain (not just reconnect's
    // internal flag) is what actually stops a send from racing ahead of
    // the catch-up gap-fill (tech-doc 003).
    onPause: () => room.outbox.pauseDrain(),
    onResume: () => room.outbox.resumeDrain(),
    resubscribe: async () => {
      const joined = await attemptInitialSubscribe(room, subscriptionClient);
      if (!continueAfterJoin(room, joined)) {
        scheduleJoinRetry(room, subscriptionClient, 1);
        throw new Error("the live subscription did not rejoin");
      }
    },
  });
}
