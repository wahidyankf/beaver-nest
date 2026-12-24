// Reconnect-across-promotion state machine (tech-doc 003's six-step order):
// pause drain -> recreate the authenticated socket -> subscribe first ->
// query missed history from the highest committed ID -> merge by server ID
// -> resume drain. A monotonically increasing generation counter invalidates
// any callback from a socket this instance has since replaced.
//
// Split into several small factory functions (state, callback binder,
// bookkeeping steps, async steps) purely to stay under this project's
// max-lines-per-function lint budget -- `createReconnect` below composes
// them, and is the only export a caller needs to know about.

/**
 * @typedef {{
 *   generation: number,
 *   highestCommittedId: string | null,
 *   pendingCatchUpMessages: unknown[],
 *   resubscribe: (() => Promise<void>) | null,
 *   fetchMissed: ((highestCommittedId: string | null) => Promise<unknown[]>) | null,
 *   mergeMessages: ((messages: unknown[]) => Promise<void>) | null,
 *   onPause: (() => void) | null,
 *   onResume: (() => void) | null,
 * }} ReconnectState
 */

/**
 * @typedef {{
 *   resubscribe?: () => Promise<void>,
 *   fetchMissed?: (highestCommittedId: string | null) => Promise<unknown[]>,
 *   mergeMessages?: (messages: unknown[]) => Promise<void>,
 *   onPause?: () => void,
 *   onResume?: () => void,
 * }} CallbackBindings
 */

/** @returns {ReconnectState} */
function createReconnectState() {
  return {
    fetchMissed: null,
    generation: 0,
    highestCommittedId: null,
    mergeMessages: null,
    onPause: null,
    onResume: null,
    pendingCatchUpMessages: [],
    resubscribe: null,
  };
}

/**
 * Late-binds the real browser collaborators. Safe to call at most once,
 * right after `family_chat.js` finishes wiring its DOM/subscription
 * closures; every argument is optional so a partial binding skips the
 * corresponding step.
 * @param {ReconnectState} state
 * @returns {(bindings?: CallbackBindings) => void}
 */
function createCallbackBinder(state) {
  /** @param {CallbackBindings} [bindings] */
  return function bindBrowserCallbacks({
    resubscribe,
    fetchMissed,
    mergeMessages,
    onPause,
    onResume,
  } = {}) {
    state.resubscribe = resubscribe ?? null;
    state.fetchMissed = fetchMissed ?? null;
    state.mergeMessages = mergeMessages ?? null;
    state.onPause = onPause ?? null;
    state.onResume = onResume ?? null;
  };
}

// Not `async` (no `await` inside): `promoteSlot` calls each of these
// in order, and takes a turn (`nextTurn`) after each one.
/**
 * @typedef {object} BookkeepingSteps
 * @property {() => void} closePriorSocketStep
 * @property {() => void} pauseDrainStep
 * @property {() => void} recreateSocketStep
 * @property {() => void} resumeDrainStep
 */

/**
 * @typedef {object} AsyncSteps
 * @property {(myGeneration: number) => Promise<void>} catchUpQueryStep
 * @property {() => Promise<void>} mergeByServerIdStep
 * @property {() => Promise<void>} subscribeFirstStep
 */

/**
 * @param {ReconnectState} state
 * @param {{close: () => void}|null} socketClient
 * @returns {BookkeepingSteps}
 */
function createBookkeepingSteps(state, socketClient) {
  return {
    closePriorSocketStep() {
      socketClient?.close();
    },

    pauseDrainStep() {
      state.onPause?.();
    },

    recreateSocketStep() {
      state.generation += 1;
    },

    resumeDrainStep() {
      state.onResume?.();
    },
  };
}

/**
 * @param {ReconnectState} state
 * @returns {AsyncSteps}
 */
function createAsyncSteps(state) {
  return {
    /** @param {number} myGeneration */
    async catchUpQueryStep(myGeneration) {
      if (!state.fetchMissed) {
        return;
      }
      const missed = await state.fetchMissed(state.highestCommittedId);
      // A newer promotion started while this query was in flight; its own
      // catch-up owns the gap from here.
      if (myGeneration !== state.generation) {
        return;
      }
      state.pendingCatchUpMessages = missed;
    },

    async mergeByServerIdStep() {
      if (state.mergeMessages && state.pendingCatchUpMessages.length > 0) {
        await state.mergeMessages(state.pendingCatchUpMessages);
      }
      state.pendingCatchUpMessages = [];
    },

    async subscribeFirstStep() {
      // The GraphQL subscription channel join must complete before the
      // catch-up query runs, so no committed message can land in the gap
      // between them.
      if (state.resubscribe) {
        await state.resubscribe();
      }
    },
  };
}

/**
 * @param {{socketClient?: {close: () => void}|null}} options
 *   `socketClient` is the room's `graphql.js` subscription client. The other
 *   real collaborators (`resubscribe`/`fetchMissed`/`mergeMessages`/
 *   `onPause`/`onResume`) are late-bound via `bindBrowserCallbacks` below,
 *   because `family_chat.js` only has the closures they need (DOM
 *   `elements`, `roomSlug`, `room.store`, `room.outbox`) once it has
 *   finished mounting -- after this factory has already run and handed
 *   `room.reconnect` back to `initRoom`.
 *
 *   Every method below other than `setHighestCommittedId` is an internal
 *   seam driven only by `promoteSlot`/this module's own tests, not a stable
 *   feature-author-facing API -- deliberately named without a leading
 *   underscore (oxlint's `no-underscore-dangle` forbids that convention
 *   here), so the doc comments carry that signal instead.
 * @returns {{
 *   bindBrowserCallbacks: (bindings?: CallbackBindings) => void,
 *   setHighestCommittedId: (id: string | null | undefined) => void,
 *   generation: () => number,
 * } & BookkeepingSteps & AsyncSteps}
 */
export function createReconnect({ socketClient = null } = {}) {
  const state = createReconnectState();

  return {
    bindBrowserCallbacks: createCallbackBinder(state),

    /** Tracks the newest message ID this room has seen, so a later
     * `promoteSlot` knows where its catch-up gap starts. */
    /** @param {string | null | undefined} id */
    setHighestCommittedId(id) {
      if (id !== null && id !== undefined) {
        state.highestCommittedId = id;
      }
    },

    ...createBookkeepingSteps(state, socketClient),
    ...createAsyncSteps(state),
    generation: () => state.generation,
  };
}

/**
 * Lets the work a synchronous step queued (the closed socket's own handlers
 * among it) run before the next step starts. The sequence has always taken
 * this turn after each step; run back to back, a reconnect after a dropped
 * socket never settles.
 * @returns {Promise<void>}
 */
function nextTurn() {
  return Promise.resolve();
}

/**
 * Runs the full ordered reconnect sequence once Caddy has routed a
 * replacement slot (tech-doc 003).
 *
 * `mayResume` is asked when the sequence ends; the drain resumes only if it
 * answers yes, so a caller that has seen a newer drop can keep the queue held.
 *
 * @param {ReturnType<typeof createReconnect>} reconnect
 * @param {{mayResume?: () => boolean}} [hooks]
 */
export async function promoteSlot(reconnect, { mayResume = () => true } = {}) {
  reconnect.pauseDrainStep();
  await nextTurn();
  // Resumed whether or not the rest finished: a catch-up that gave up would
  // otherwise leave the outbox paused for good, holding every queued send.
  try {
    reconnect.closePriorSocketStep();
    await nextTurn();
    reconnect.recreateSocketStep();
    await nextTurn();
    const myGeneration = reconnect.generation();
    await reconnect.subscribeFirstStep();
    await reconnect.catchUpQueryStep(myGeneration);
    await reconnect.mergeByServerIdStep();
  } finally {
    if (mayResume()) {
      reconnect.resumeDrainStep();
    }
    await nextTurn();
  }
}

/**
 * Forces a fresh connection attempt every time the page becomes visible
 * again. A mobile PWA suspended in the background routinely freezes JS
 * timers and silently kills the underlying transport without ever firing a
 * clean close event -- the native WebSocket's own `readyState` can go on
 * reporting "open" long after the connection is actually dead, so a check
 * like "only reconnect if not connected" is not a reliable gate here
 * (confirmed against a real severed connection in this plan's own E2E
 * proof: gating on that check left the stale connection undetected and no
 * reconnect ever fired). Unconditional means an occasional harmless extra
 * reconnect cycle on an already-healthy connection -- cheap and idempotent,
 * since it only re-runs the existing `onReconnect` catch-up sequence
 * (`mount_browser.js`) -- which is a much better trade than a silently stale
 * room. Deliberately does *not* call `promoteSlot` itself: forcing the
 * transport reconnect here is enough, since that catch-up sequence already
 * runs once the fresh connection actually opens, exactly as it does for a
 * Caddy promotion.
 * @param {{reconnectNow: () => void}} socketClient
 */
export function resumeFromBackground(socketClient) {
  socketClient.reconnectNow();
}
