// Wires a mounted room's DOM/outbox/store/reconnect collaborators to the
// real browser -- split out of `family_chat.js`, and split further into
// several small functions, purely to stay under this project's
// max-lines/max-lines-per-function lint budget. `mountBrowser` below is the
// only export `family_chat.js` needs to know about.

import { resumeFromBackground } from "./reconnect.js";
import { isNearBottom } from "./message_render.js";
import {
  renderResumedPendingMessages,
  wireComposer,
} from "./mount_browser_composer.js";
import { wirePushControls } from "./push_ux.js";
import {
  attemptInitialSubscribe,
  bindBanner,
  bindReconnectCallbacks,
  continueAfterJoin,
  jumpToNewest,
  loadInitialMessages,
  reachedBottom,
  refreshBanner,
  scheduleJoinRetry,
  wireSocketRecovery,
} from "./mount_browser_sync.js";
import { wireMessageActions } from "./mount_browser_actions.js";
import { wireReplyStrip } from "./mount_browser_reply_strip.js";
import { wireQuoteJump } from "./mount_browser_jump.js";
import { observeDiagrams } from "../diagrams/mermaid_diagrams.js";
import { createBottomFollower } from "../scroll_follow.js";

/**
 * Only the fields `mountBrowser` itself reads/writes. Every collaborator type
 * below is referenced through an inline `import(...)` (rather than a
 * top-level static import of the factory) since this module never
 * constructs any of them itself -- `family_chat.js` does -- and a plain
 * type-only reference to a statically imported name is invisible to
 * oxlint's own (comment-blind) `no-unused-vars` check.
 * @typedef {object} MountableRoom
 * @property {string} roomSlug
 * @property {string} userId
 * @property {ReturnType<typeof import("./outbox.js").createOutbox>} outbox
 * @property {ReturnType<typeof import("./real_store.js").createRealStore>} store
 * @property {ReturnType<typeof import("./push.js").createPush>} push
 * @property {ReturnType<typeof import("./reconnect.js").createReconnect>} reconnect
 * @property {ReturnType<typeof import("./history.js").createHistory>} history
 * @property {ReturnType<typeof import("./composer.js").createComposer>} composer
 * @property {ReturnType<typeof import("./reply_target.js").createReplyTarget>} [replyTarget]
 * @property {import("./clock.js").Clock} clock
 * @property {import("./graphql.js").GraphqlRequest} request
 * @property {(file: File) => Promise<{id: string}>} [uploadAttachment]
 * @property {(id: string) => Promise<void>} [discardAttachment]
 */

/** @typedef {ReturnType<typeof import("./graphql.js").createSubscriptionClient>} SubscriptionClient */

/**
 * @param {MountableRoom} room
 * @param {import("./elements.js").FamilyChatElements} elements
 */
function wireOnlineOfflineBanner(room, elements) {
  globalThis.window.addEventListener("online", () => {
    refreshBanner(room);
    room.outbox.reportBrowserEvent("online");
  });
  globalThis.window.addEventListener("offline", () => {
    elements.offlineBanner.hidden = false;
    // Tells the queue too, not just the banner: a message composed from here
    // on holds at "Waiting for connection" rather than attempting a send
    // that cannot reach anything.
    room.outbox.reportBrowserEvent("offline");
  });
  // Node's `navigator` (a test without a page) has no `onLine`, which is not the same as offline.
  if (
    typeof navigator !== "undefined" &&
    "onLine" in navigator &&
    !navigator.onLine
  ) {
    elements.offlineBanner.hidden = false;
    // A room opened while already offline starts in the same state the
    // `offline` event would have put it in; that event only fires on a
    // transition, so nothing else would ever tell the queue.
    room.outbox.reportBrowserEvent("offline");
  }
}

/**
 * Reaching the end of the rendered window is what advances this member's
 * stored read position -- and, while the window deliberately stops short of
 * the newest committed message, what loads the next page instead. Guarded so
 * an ordinary scroll gesture (which fires this many times per second) does
 * no repeated work once the same newest message has already been recorded.
 * @param {MountableRoom} room
 * @param {import("./elements.js").FamilyChatElements} elements
 */
function wireReadPosition(room, elements) {
  /** @type {string | null} */
  let recordedNewestId = null;
  elements.history.addEventListener(
    "scroll",
    () => {
      if (!isNearBottom(elements)) {
        return;
      }
      const newestId = room.store.newestId();
      if (newestId === recordedNewestId && !room.store.hasNewer()) {
        return;
      }
      recordedNewestId = newestId;
      void reachedBottom(room);
    },
    { passive: true },
  );
}

/**
 * @param {MountableRoom} room
 * @param {import("./elements.js").FamilyChatElements} elements
 */
function wireComposerAndHistory(room, elements) {
  elements.loadOlder.addEventListener("click", () => {
    void room.history.loadOlder();
  });
  // The indicator doubles as the way back to the newest message, whether it
  // is showing because an arrival landed off-screen or because the resumed
  // window stops short of the newest page.
  elements.newMessages.addEventListener("click", () => {
    void jumpToNewest(room);
  });
  wireComposer(room, elements);
  wireReadPosition(room, elements);
  wireMessageActions(room, elements, room.clock);
  wireReplyStrip(room, elements);
  wireQuoteJump(room, elements);
}

/**
 * The room is ready, unless the page already says its session expired: that state is the member's cue to sign in again.
 * @param {HTMLElement} roomElement
 */
function markRoomReady(roomElement) {
  if (roomElement.dataset["connectionState"] !== "auth-expired") {
    roomElement.dataset["connectionState"] = "ready";
  }
}

/**
 * Draws the marked diagrams in the history/**
 * Draws the marked diagrams in the history, for committed messages that arrive at any time (ADR 004, Decision 3).
 * The history keeps its one tab stop, so the drawings add none (`focusable: false`). The watcher stops when the page
 * goes away; a page restored from the back-forward cache keeps it, because its state is still live.
 * @param {import("./elements.js").FamilyChatElements} elements
 */
function wireDiagrams(elements) {
  const diagrams = observeDiagrams(elements.history, { focusable: false });
  // A drawn diagram changes the height of its message: a reader at the bottom stays at the newest message (ADR 004).
  // The room places its reader itself (the last read position), so the follower waits for its explicit newest placement
  // or the reader's first scroll.
  const follower = createBottomFollower(elements.history, {
    startAtBottom: false,
  });
  globalThis.window.addEventListener(
    "pagehide",
    (event) => {
      if (!event.persisted) {
        diagrams.disconnect();
        follower.dispose();
      }
    },
    { once: true },
  );
}

/**
 * @param {MountableRoom} room
 * @param {import("./elements.js").FamilyChatElements} elements
 * @param {{subscriptionClient: SubscriptionClient}} context
 * @returns {Promise<void>}
 */
export async function mountBrowser(room, elements, { subscriptionClient }) {
  // Not the family chat route; nothing to mount.
  if (!elements.room) {
    return;
  }
  const roomElement = elements.room;
  roomElement.dataset["connectionState"] = "booting";

  wirePushControls(room, elements);
  wireComposerAndHistory(room, elements);
  wireDiagrams(elements);
  wireOnlineOfflineBanner(room, elements);
  bindReconnectCallbacks(room, subscriptionClient);

  bindBanner(room, elements.offlineBanner);
  await loadInitialMessages(room);
  renderResumedPendingMessages(room, elements);
  elements.input.disabled = false;
  elements.send.disabled = false;

  // The room is ready once its first live join has succeeded or failed: read and send work either way. A failed join
  // is retried by the sync module, and a successful one fills the gap the room missed.
  const joined = await attemptInitialSubscribe(room, subscriptionClient);
  markRoomReady(roomElement);
  if (!continueAfterJoin(room, joined)) {
    scheduleJoinRetry(room, subscriptionClient, 1);
  }

  // A dropped and reopened socket catches up before the queue sends again, rather than silently missing messages or
  // racing a send ahead of the gap-fill.
  wireSocketRecovery(room, subscriptionClient);

  // A backgrounded mobile PWA routinely freezes JS timers and silently
  // kills the socket without a clean close event, so waiting on phoenix's
  // own passive reconnect can leave the room stale well after the tab is
  // foregrounded again; check and force a fresh connection immediately
  // instead. The forced connection's own `onOpen` still runs the ordered
  // catch-up sequence above -- this only ever decides *whether* to force it.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      resumeFromBackground(subscriptionClient);
    }
  });
}
