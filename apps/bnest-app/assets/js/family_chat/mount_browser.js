// Wires a mounted room's DOM/outbox/store/reconnect collaborators to the
// real browser -- split out of `family_chat.js`, and split further into
// several small functions, purely to stay under this project's
// max-lines/max-lines-per-function lint budget. `mountBrowser` below is the
// only export `family_chat.js` needs to know about.

import {
  COMPACT_TEXT,
  CONTROL_TEXT,
  DISABLE_COMPACT_TEXT,
  DISABLE_TEXT,
} from "./push.js";
import { promoteSlot, resumeFromBackground } from "./reconnect.js";
import { isNearBottom } from "./message_render.js";
import {
  renderResumedPendingMessages,
  wireComposer,
} from "./mount_browser_composer.js";
import {
  attemptPushSubscribe,
  attemptPushDisable,
  fetchCurrentSubscriptionActive,
} from "./push_ux.js";
import {
  bindReconnectCallbacks,
  loadInitialMessages,
  attemptInitialSubscribe,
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
function wirePushControls(room, elements) {
  function renderPushControl() {
    // The header shows the short label and keeps the full text as the
    // accessible name, so both push states fit the header's one row.
    const text = room.push.controlText();
    elements.pushControl.textContent = COMPACT_TEXT[text] ?? text;
    elements.pushControl.setAttribute("aria-label", text);
    elements.pushControl.disabled = text !== CONTROL_TEXT.OFF;
    elements.pushDisable.textContent = DISABLE_COMPACT_TEXT;
    elements.pushDisable.setAttribute("aria-label", DISABLE_TEXT);
    elements.pushDisable.hidden = text !== CONTROL_TEXT.ON;
  }

  elements.pushControl.addEventListener("click", () => {
    // Informational states never re-prompt.
    if (room.push.controlText() !== CONTROL_TEXT.OFF) return;
    void attemptPushSubscribe(room.request).then((enabled) => {
      if (enabled) room.push.enable();
      renderPushControl();
    });
  });

  elements.pushDisable.addEventListener("click", () => {
    void room.push.select(DISABLE_TEXT).then(() => {
      renderPushControl();
      void attemptPushDisable(room.request);
    });
  });

  renderPushControl();
  void fetchCurrentSubscriptionActive(room.request).then((active) => {
    if (active) {
      room.push.enable();
      renderPushControl();
    }
  });
}

/**
 * @param {MountableRoom} room
 * @param {import("./elements.js").FamilyChatElements} elements
 */
function wireOnlineOfflineBanner(room, elements) {
  window.addEventListener("online", () => {
    elements.offlineBanner.hidden = true;
    room.outbox.reportBrowserEvent("online");
  });
  window.addEventListener("offline", () => {
    elements.offlineBanner.hidden = false;
    // Tells the queue too, not just the banner: a message composed from here
    // on holds at "Waiting for connection" rather than attempting a send
    // that cannot reach anything.
    room.outbox.reportBrowserEvent("offline");
  });
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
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
      if (!isNearBottom(elements)) return;
      const newestId = room.store.newestId();
      if (newestId === recordedNewestId && !room.store.hasNewer()) return;
      recordedNewestId = newestId;
      void room.history.reportScrolledToBottom();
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
    void room.history.jumpToLatest();
  });
  wireComposer(room, elements);
  wireReadPosition(room, elements);
  wireMessageActions(room, elements, room.clock);
  wireReplyStrip(room, elements);
  wireQuoteJump(room, elements);
}

/**
 * Draws the marked diagrams in the history, for committed messages that arrive at any time (ADR 004, Decision 3).
 * The history keeps its one tab stop, so the drawings add none (`focusable: false`). The watcher stops when the page
 * goes away; a page restored from the back-forward cache keeps it, because its state is still live.
 * @param {import("./elements.js").FamilyChatElements} elements
 */
function wireDiagrams(elements) {
  const diagrams = observeDiagrams(elements.history, { focusable: false });
  // A drawn diagram changes the height of its message: a reader at the bottom stays at the newest message (ADR 004).
  // The room places its reader itself (the last read position), so the follower waits for their first scroll.
  const follower = createBottomFollower(elements.history, {
    startAtBottom: false,
  });
  window.addEventListener(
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
 */
export async function mountBrowser(room, elements, { subscriptionClient }) {
  // Not the family chat route; nothing to mount.
  if (!elements.room) return;
  const roomElement = elements.room;
  roomElement.dataset["connectionState"] = "booting";

  wirePushControls(room, elements);
  wireComposerAndHistory(room, elements);
  wireDiagrams(elements);
  wireOnlineOfflineBanner(room, elements);
  bindReconnectCallbacks(room, subscriptionClient);

  const loaded = await loadInitialMessages(room);
  // Every attempt failed: say so where the member already looks for it, and
  // carry on -- a queued send still goes out when the connection returns.
  if (!loaded) elements.offlineBanner.hidden = false;
  renderResumedPendingMessages(room, elements);
  elements.input.disabled = false;
  elements.send.disabled = false;
  roomElement.dataset["connectionState"] = "ready";

  await attemptInitialSubscribe(room, roomElement, subscriptionClient);

  // A real socket reconnect (Caddy having cut over to a replacement slot, or
  // any transient drop) re-runs the full ordered promotion sequence --
  // subscribe first, catch up any gap, merge, only then resume the outbox
  // drain (tech-doc 003) -- rather than silently missing messages or racing
  // a send ahead of the gap-fill.
  subscriptionClient.onReconnect(() => {
    // A promotion that gave up has already resumed the drain; the next
    // reconnect runs the sequence again, so there is nothing more to do here.
    promoteSlot(room.reconnect).catch(() => null);
  });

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
