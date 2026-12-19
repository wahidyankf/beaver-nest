// The bounded wait a send makes for in-flight photo uploads, split from
// `chat_attach_draft.js` to stay inside this project's line budgets. The
// draft owns the upload promises; this module only races them against
// one timeout and re-scans, so a photo picked during the wait is waited
// for too and goes with that message.

/** @typedef {import("./chat_attach_draft.js").AttachDraftItem} AttachDraftItem */

// How long a send waits for in-flight photo uploads before it refuses
// (draft preserved) instead of hanging: generous for a slow uplink
// carrying a 5 MiB photo, bounded so an offline or hung upload can
// never hang Send forever.
export const ATTACH_SEND_WAIT_TIMEOUT_MS = 30_000;

/**
 * What a wait for in-flight uploads settles as: every photo ready, at
 * least one failed, or the bounded wait ran out with uploads still
 * in flight. Failed and timeout both leave the draft intact for the
 * member to retry or remove.
 * @typedef {"ready" | "failed" | "timeout"} AttachSendWaitOutcome
 */

/**
 * @param {AttachDraftItem[]} items
 * @param {Map<string, Promise<void>>} pendingUploads
 * @param {Set<Promise<unknown>>} pendingAdds
 * @param {{
 *   setTimer: (fn: () => void, delayMs: number) => unknown,
 *   clearTimer: (handle: unknown) => void,
 * }} timers
 * @param {number} timeoutMs
 * @returns {Promise<AttachSendWaitOutcome>}
 */
async function waitLoop(items, pendingUploads, pendingAdds, timers, timeoutMs) {
  const outcome = () =>
    items.some((item) => item.status === "failed") ? "failed" : "ready";
  if (pendingUploads.size === 0 && pendingAdds.size === 0) {
    return outcome();
  }

  // The timer callback flips this between awaits; a property keeps its declared type across them.
  /** @type {{timedOut: boolean}} */
  const wait = { timedOut: false };
  /** @type {unknown} */
  let handle;
  /** @type {Promise<void>} */
  const timeout = new Promise((resolve) => {
    handle = timers.setTimer(() => {
      wait.timedOut = true;
      resolve();
    }, timeoutMs);
  });
  try {
    for (;;) {
      if (wait.timedOut) {
        return "timeout";
      }
      if (pendingUploads.size === 0 && pendingAdds.size === 0) {
        return outcome();
      }
      const inFlight = [...pendingUploads.values(), ...pendingAdds];
      // oxlint-disable-next-line eslint/no-await-in-loop -- each round lets the in-flight uploads land before re-scanning the draft
      await Promise.race([Promise.allSettled(inFlight), timeout]);
    }
  } finally {
    timers.clearTimer(handle);
  }
}

/**
 * The draft's send-wait method, over the draft's own pending-upload and
 * pending-pick trackers and its injected timers.
 * @param {{
 *   items: AttachDraftItem[],
 *   pendingUploads: Map<string, Promise<void>>,
 *   pendingAdds: Set<Promise<unknown>>,
 *   setTimer: (fn: () => void, delayMs: number) => unknown,
 *   clearTimer: (handle: unknown) => void,
 * }} deps
 * @returns {{waitForUploadsToSettle: (timeoutMs?: number) => Promise<AttachSendWaitOutcome>}}
 */
export function sendWaitMethods({
  items,
  pendingUploads,
  pendingAdds,
  setTimer,
  clearTimer,
}) {
  return {
    /**
     * Waits, bounded by `timeoutMs`, until no photo is still uploading
     * (a photo picked during the wait is waited for too), then reports
     * whether every photo is ready. A failed or timed-out upload
     * settles the wait instead of hanging it; the draft keeps its
     * photos either way.
     * @param {number} [timeoutMs]
     * @returns {Promise<AttachSendWaitOutcome>}
     */
    waitForUploadsToSettle(timeoutMs = ATTACH_SEND_WAIT_TIMEOUT_MS) {
      return waitLoop(
        items,
        pendingUploads,
        pendingAdds,
        { clearTimer, setTimer },
        timeoutMs,
      );
    },
  };
}
