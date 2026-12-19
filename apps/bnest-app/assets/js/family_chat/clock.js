// Centralizes every wall-clock/randomness/timer source the Family Chat
// modules use (outbox backoff, reconnect catch-up timing, seeded fixtures),
// so tests can inject a deterministic clock instead of depending on real
// `Date.now`/`Math.random`/`setTimeout` (this plan's REFACTOR requirement).

/**
 * @typedef {object} Clock
 * @property {() => number} now
 * @property {() => number} random
 * @property {(fn: () => void, delayMs: number) => unknown} setTimer
 * @property {(handle: unknown) => void} clearTimer
 */

/**
 * Whether `handle` can be a handle `setTimeout` returned: a number in a
 * browser, an object under Node. `setTimer` returns whatever `setTimeout`
 * returns for this lib target (`number` in the DOM lib this tsconfig
 * selects); `clearTimer`'s own signature keeps that opaque as `unknown` so
 * callers never depend on the underlying handle's shape, and this guard is
 * the boundary where that opacity ends.
 * @param {unknown} handle
 * @returns {handle is number}
 */
export function isTimerHandle(handle) {
  return (
    typeof handle === "number" ||
    (typeof handle === "object" && handle !== null)
  );
}

/** @returns {Clock} */
export function createSystemClock() {
  return {
    // Clearing anything else is a no-op, as `clearTimeout` treats it.
    clearTimer: (handle) => {
      if (isTimerHandle(handle)) {
        clearTimeout(handle);
      }
    },
    now: () => Date.now(),
    random: () => Math.random(),
    setTimer: (fn, delayMs) => setTimeout(fn, delayMs),
  };
}
