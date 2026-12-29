// The real (browser) message-list store: message list + scroll anchor +
// live region -- split out of `family_chat.js`, and split further into
// several small factory functions (plus `message_render.js` for the
// rendering primitives they share and `real_store_render.js` for the
// window-rendering method groups), purely to stay under this project's
// max-lines/max-lines-per-function lint budget. `createRealStore` below is
// the only export `family_chat.js`/`mount_browser.js` need to know about.
//
// Where the visitor is placed in the conversation is decided by
// `history.js`; this module only carries it out. Two rendering entry points
// exist because there are two landing places: `renderInitial` for the newest
// page (scrolled to the bottom, the way a chat room is expected to open) and
// `renderResumed` for a window anchored on the unread marker.

import {
  isNearBottom,
  messageNode,
  scrollToBottom,
  setNewMessagesIndicator,
} from "./message_render.js";
import { syncManualActions } from "./message_manual_render.js";
import {
  createAppendNewerMethods,
  createInitialRenderMethods,
  createPrependOlderMethods,
  createResumeRenderMethods,
} from "./real_store_render.js";
import { createRovingFocus, withRovingRefresh } from "./roving_focus.js";
import { removeKeepingFocus } from "./row_focus.js";

/** @typedef {import("./message_render.js").RenderableMessage} RenderableMessage */
/** @typedef {import("./real_store_render.js").RealStoreState} RealStoreState */

/**
 * @typedef {object} PendingRenderMethods
 * @property {(clientMessageId: string) => void} removePending
 * @property {(message: RenderableMessage) => void} renderPending
 * @property {(clientMessageId: string, status: string) => void} updatePendingStatus
 */

/**
 * @typedef {object} ArrivalMethods
 * @property {(clientMessageId: string, committedMessage: RenderableMessage) => void} reconcile
 * @property {(message: RenderableMessage) => Promise<void>} receiveRemoteMessage
 */

/**
 * @typedef {object} ReaderMethods
 * @property {() => boolean} hasNewer
 * @property {() => boolean} isAtBottom
 * @property {() => void} scrolledToBottom
 * @property {(id: string) => boolean} hasRendered
 * @property {() => string | null} newestId
 * @property {() => string | null} oldestId
 */

/** @typedef {import("./roving_focus.js").RovingFocus} RovingFocus */

/**
 * @typedef {ReturnType<typeof createInitialRenderMethods>
 *   & ReturnType<typeof createResumeRenderMethods>
 *   & ReturnType<typeof createPrependOlderMethods>
 *   & ReturnType<typeof createAppendNewerMethods>
 *   & PendingRenderMethods
 *   & ArrivalMethods} RenderingMethods
 */

/**
 * @typedef {RenderingMethods & ReaderMethods & {
 *   rovingCurrent: RovingFocus["current"],
 *   rovingMove: RovingFocus["move"],
 *   rovingMoveTo: RovingFocus["moveTo"],
 * }} RealStore
 */

/**
 * Orders two message ids: numerically when both are decimal, as the server writes them, and as text otherwise.
 * @param {string} a
 * @param {string} b
 * @returns {number} negative when a comes first, positive when b does, 0 when they are the same id
 */
export function compareMessageIds(a, b) {
  if (/^\d+$/u.test(a) && /^\d+$/u.test(b)) {
    const first = BigInt(a);
    const second = BigInt(b);
    if (first === second) {
      return 0;
    }
    return first < second ? -1 : 1;
  }
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/**
 * Records a committed row under its server id, and moves the newest id forward only: a late arrival never lowers it.
 * @param {RealStoreState} state
 * @param {string} key
 * @param {HTMLLIElement} node
 */
function recordCommitted(state, key, node) {
  state.rendered.set(key, node);
  if (
    state.newestKnownId === null ||
    compareMessageIds(key, state.newestKnownId) > 0
  ) {
    state.newestKnownId = key;
  }
}

/**
 * Puts a committed row where its server id belongs: before the first committed row with a greater id, else last.
 * Pending rows are keyed by their client id, which is never a decimal server id, so they never count as a successor.
 * @param {import("./elements.js").FamilyChatElements} elements
 * @param {RealStoreState} state
 * @param {string} key
 * @param {HTMLLIElement} node
 * @returns {boolean} whether the row is now the newest committed row
 */
function placeCommitted(elements, state, key, node) {
  /** @type {string | null} */
  let successorKey = null;
  for (const renderedKey of state.rendered.keys()) {
    if (
      !/^\d+$/u.test(renderedKey) ||
      compareMessageIds(renderedKey, key) <= 0
    ) {
      continue;
    }
    if (
      successorKey === null ||
      compareMessageIds(renderedKey, successorKey) < 0
    ) {
      successorKey = renderedKey;
    }
  }
  const successor =
    successorKey === null ? undefined : state.rendered.get(successorKey);
  if (successor) {
    elements.list.insertBefore(node, successor);
  } else {
    elements.list.append(node);
  }
  recordCommitted(state, key, node);
  elements.empty.hidden = state.rendered.size > 0;
  return successor === undefined;
}

/** @returns {RealStoreState} */
function createRealStoreState() {
  return {
    atBottom: true,
    hasNewer: false,
    newestKnownId: null,
    oldestKnownId: null,
    rendered: new Map(),
  };
}

/**
 * @param {import("./elements.js").FamilyChatElements} elements
 * @param {RealStoreState} state
 * @returns {PendingRenderMethods}
 */
function createPendingRenderMethods(elements, state) {
  return {
    /**
     * A discarded message leaves the room with no committed copy.
     * @param {string} clientMessageId
     */
    removePending(clientMessageId) {
      state.rendered.get(clientMessageId)?.remove();
      state.rendered.delete(clientMessageId);
      elements.empty.hidden = state.rendered.size > 0;
    },

    /** @param {RenderableMessage} message */
    renderPending(message) {
      const node = messageNode(message, { pending: true });
      elements.list.append(node);
      state.rendered.set(message.clientMessageId ?? "", node);
      // The member's own queued message is the room's first content.
      elements.empty.hidden = state.rendered.size > 0;
      // Always, not only when already near the bottom: this row is the
      // member's own message, and a send that leaves it off-screen -- which
      // is what happens to anyone writing from their unread marker -- reads
      // as the message never having been sent.
      scrollToBottom(elements);
      state.atBottom = true;
      // While the window still stops short of the newest committed message
      // the indicator stays up: it is the way to the messages this send did
      // not catch up on.
      if (!state.hasNewer) {
        setNewMessagesIndicator(elements, false);
      }
    },

    /**
     * @param {string} clientMessageId
     * @param {string} status
     */
    updatePendingStatus(clientMessageId, status) {
      const node = state.rendered.get(clientMessageId);
      const statusNode = node?.querySelector(
        '[data-role="family-chat-message-status"]',
      );
      if (statusNode) {
        statusNode.textContent = status;
      }
      if (node) {
        node.dataset["deliveryState"] = status;
        syncManualActions(node, status);
      }
    },
  };
}

/**
 * @param {import("./elements.js").FamilyChatElements} elements
 * @param {RealStoreState} state
 * @param {string | null} currentUserId
 * @returns {Pick<ArrivalMethods, "reconcile">}
 */
function createReconcileMethod(elements, state, currentUserId) {
  return {
    /**
     * @param {string} clientMessageId
     * @param {RenderableMessage} committedMessage
     */
    reconcile(clientMessageId, committedMessage) {
      const pendingNode = state.rendered.get(clientMessageId);
      const committedKey = committedMessage.id ?? "";
      const existingCommittedNode = state.rendered.get(committedKey);

      // The subscription push for this same message already rendered it
      // (a race against this send's own mutation response, since tech-doc
      // 008's subscription payload never carries the client-chosen ID) --
      // the committed row is already correct on screen, so just drop the
      // now-redundant pending row instead of creating a second copy of it.
      if (existingCommittedNode) {
        if (pendingNode && pendingNode !== existingCommittedNode) {
          removeKeepingFocus(pendingNode, existingCommittedNode);
        }
        state.rendered.delete(clientMessageId);
        return;
      }

      const node = messageNode(committedMessage, {
        currentUserId,
        pending: false,
      });
      if (pendingNode) {
        // The committed row goes where its server id belongs: a newer committed message may have arrived while our own
        // send was pending, and it must stay before the row this send becomes.
        state.rendered.delete(clientMessageId);
        placeCommitted(elements, state, committedKey, node);
        removeKeepingFocus(pendingNode, node);
      } else {
        state.rendered.delete(clientMessageId);
        placeCommitted(elements, state, committedKey, node);
      }
    },
  };
}

/**
 * @param {import("./elements.js").FamilyChatElements} elements
 * @param {RenderableMessage} message
 */
function announceArrival(elements, message) {
  const senderLabel =
    message.senderKind === "system" ? "System" : message.senderDisplayName;
  elements.liveRegion.textContent = `New message from ${senderLabel}: ${message.body}`;
}

/**
 * @param {import("./elements.js").FamilyChatElements} elements
 * @param {RealStoreState} state
 */
function reportPending(elements, state) {
  state.atBottom = false;
  setNewMessagesIndicator(elements, true);
}

/**
 * @param {import("./elements.js").FamilyChatElements} elements
 * @param {RealStoreState} state
 * @param {string | null} currentUserId
 * @returns {Pick<ArrivalMethods, "receiveRemoteMessage">}
 */
function createReceiveRemoteMessageMethod(elements, state, currentUserId) {
  return {
    /** @param {RenderableMessage} message */
    async receiveRemoteMessage(message) {
      await Promise.resolve();
      const key = message.id ?? "";
      // Already reconciled from our own send.
      if (state.rendered.has(key)) {
        return;
      }

      // The rendered window deliberately stops short of the newest committed
      // message, so this arrival is not contiguous with it: appending would
      // render it directly after an older message with a silent gap in
      // between. Report it instead, and let the visitor reach it by reading
      // forward or jumping to the newest page.
      if (state.hasNewer) {
        reportPending(elements, state);
        announceArrival(elements, message);
        return;
      }

      const wasNearBottom = isNearBottom(elements);
      const node = messageNode(message, {
        currentUserId,
        pending: false,
      });
      // A message that is not the newest committed one fills a gap below the newest row. It goes into its place
      // silently: the visitor is not at the bottom it would scroll to, and the indicator describes only new arrivals.
      if (!placeCommitted(elements, state, key, node)) {
        return;
      }

      if (wasNearBottom) {
        state.atBottom = true;
        setNewMessagesIndicator(elements, false);
        scrollToBottom(elements);
      } else {
        reportPending(elements, state);
      }

      announceArrival(elements, message);
    },
  };
}

/**
 * @param {import("./elements.js").FamilyChatElements} elements
 * @param {RealStoreState} state
 * @returns {Pick<ReaderMethods, "hasNewer" | "isAtBottom" | "scrolledToBottom">}
 */
function createArrivalReaderMethods(elements, state) {
  return {
    hasNewer() {
      return state.hasNewer;
    },

    isAtBottom() {
      return state.atBottom;
    },

    /** Records that the visitor has reached the end of the rendered window. */
    scrolledToBottom() {
      state.atBottom = true;
      if (!state.hasNewer) {
        setNewMessagesIndicator(elements, false);
      }
    },
  };
}

/**
 * @param {RealStoreState} state
 * @returns {Pick<ReaderMethods, "hasRendered" | "newestId" | "oldestId">}
 */
function createCursorReaderMethods(state) {
  return {
    /**
     * @param {string} id
     * @returns {boolean}
     */
    hasRendered(id) {
      return state.rendered.has(id);
    },

    newestId() {
      return state.newestKnownId;
    },

    oldestId() {
      return state.oldestKnownId;
    },
  };
}

/**
 * @param {{
 *   roomSlug: string,
 *   elements: import("./elements.js").FamilyChatElements,
 *   currentUserId?: string | null,
 * }} options
 * @returns {RealStore}
 */
export function createRealStore({ elements, currentUserId = null }) {
  const state = createRealStoreState();
  const roving = createRovingFocus(elements.list);
  /** @type {RenderingMethods} */
  const rendering = {
    ...createInitialRenderMethods(elements, state, currentUserId),
    ...createResumeRenderMethods(elements, state, currentUserId),
    ...createPrependOlderMethods(elements, state, currentUserId),
    ...createAppendNewerMethods(elements, state, currentUserId),
    ...createPendingRenderMethods(elements, state),
    ...createReconcileMethod(elements, state, currentUserId),
    ...createReceiveRemoteMessageMethod(elements, state, currentUserId),
  };
  // The visitor's own send moves the history's stop to the row it adds, so Tab reaches what they sent (ADR 003,
  // Decision 6). On reconcile that row takes the server's id; the stop then falls back to the newest, which is that row.
  const renderPendingRow = rendering.renderPending;
  rendering.renderPending = (message) => {
    renderPendingRow(message);
    roving.moveTo(message.clientMessageId ?? "");
  };
  return {
    ...withRovingRefresh(rendering, roving),
    ...createArrivalReaderMethods(elements, state),
    ...createCursorReaderMethods(state),
    rovingCurrent: () => roving.current(),
    rovingMove: (key) => roving.move(key),
    rovingMoveTo: (messageKey) => roving.moveTo(messageKey),
  };
}
