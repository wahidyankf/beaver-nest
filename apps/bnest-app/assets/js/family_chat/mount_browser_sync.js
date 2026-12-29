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

// The room's link to the server, kept per room. `cursor` is the newest committed id that every message up to it is held,
// or known not to be needed. `gapOpen` is set once the live feed can deliver, and cleared only when a fetch has covered
// everything after the cursor, so a message committed before the feed opened is never skipped. The two `*Down` flags
// drive the offline banner.

/**
 * @typedef {object} LinkState
 * @property {HTMLElement | null} banner
 * @property {boolean} catchUpDown
 * @property {string | null} cursor
 * @property {boolean} gapOpen
 * @property {boolean} joinDown
 * @property {boolean} loaded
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
    gapOpen: false,
    joinDown: false,
    loaded: false,
  };
  linkStates.set(room, fresh);
  return fresh;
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
 * The id a catch-up asks the server for everything after: the cursor while a gap is open, else the newest message the
 * room renders. A message the room renders is never a reason to fetch an older one.
 * @param {MountableRoom} room
 * @returns {string | null}
 */
export function resumeCursorOf(room) {
  const link = linkOf(room);
  if (link.gapOpen) {
    return link.cursor;
  }
  return room.store.newestId() ?? link.cursor;
}

/**
 * The live feed can deliver from now on, so a gap opens at the newest message the room holds.
 * @param {MountableRoom} room
 */
function openGap(room) {
  const link = linkOf(room);
  if (link.gapOpen) {
    return;
  }
  link.cursor = room.store.newestId() ?? link.cursor;
  link.gapOpen = true;
}

/**
 * The room holds every message up to its newest one: a window at its newest message, or one a fetch has just brought
 * up to date, has no gap to keep.
 * @param {MountableRoom} room
 */
export function settleCursorAtNewest(room) {
  const link = linkOf(room);
  link.cursor = room.store.newestId() ?? link.cursor;
  link.gapOpen = false;
}

/**
 * A fetch covered the gap: the room holds everything up to its newest message, and the outage it showed is over.
 * @param {MountableRoom} room
 */
function closeGap(room) {
  settleCursorAtNewest(room);
  linkOf(room).catchUpDown = false;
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
  openGap(room);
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
 * Real merge-by-server-ID step: renders each fetched message the room does not show yet, in server-id order, then
 * closes the gap the fetch covered. Rows are awaited one at a time, so they land in the order the server listed them.
 * @param {MountableRoom} room
 * @param {unknown[]} rawMessages
 */
export async function mergeMissedMessages(room, rawMessages) {
  await renderInOrder(
    room,
    rawMessages.filter((raw) => isRenderableMessage(raw)),
  );
  closeGap(room);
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
  try {
    const missed = await retryWithBackoff(room, () =>
      fetchMissedMessages(room, afterId),
    );
    if (missed.length === 0) {
      closeGap(room);
    }
    return missed;
  } catch (error) {
    markCatchUpDown(room);
    throw error;
  }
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
      await subscribeToRoom(room, subscriptionClient);
    },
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
    linkOf(room).loaded = true;
    return true;
  } catch {
    markCatchUpDown(room);
    return false;
  }
}

/**
 * The catch-up after a successful join: it fills what the room missed before the feed opened, from the cursor the room
 * held at the join. It skips a window that stops short of the newest message, and a room whose first load gave up.
 * @param {MountableRoom} room
 * @returns {Promise<void>}
 */
export async function catchUpAfterJoin(room) {
  if (!linkOf(room).loaded || room.store.hasNewer()) {
    return;
  }
  try {
    const missed = await retryWithBackoff(room, () =>
      fetchMissedMessages(room, resumeCursorOf(room)),
    );
    await mergeMissedMessages(room, missed);
  } catch {
    // The banner tells the member the room is behind. The next reconnect's catch-up fills the gap from the cursor.
    markCatchUpDown(room);
  }
}

/**
 * The member reached the bottom of the window. A window that stops short of the newest message loads its next page,
 * and once that page reaches the newest message the room holds everything up to it.
 * @param {MountableRoom} room
 * @returns {Promise<void>}
 */
export async function reachedBottom(room) {
  const wasShort = room.store.hasNewer();
  await room.history.reportScrolledToBottom();
  if (wasShort && !room.store.hasNewer()) {
    settleCursorAtNewest(room);
  }
}

/**
 * The member asked for the newest page. It is contiguous, so the room holds everything up to its newest message.
 * @param {MountableRoom} room
 * @returns {Promise<void>}
 */
export async function jumpToNewest(room) {
  await room.history.jumpToLatest();
  settleCursorAtNewest(room);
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
  room.clock.setTimer(
    () => {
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
