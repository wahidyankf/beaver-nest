// Pure retry/backoff formula (tech-doc 003): base delays double each attempt
// through 32s, then hold at a 60s ceiling; every delay is jittered by a
// uniform factor in [0.8, 1.2] and never exceeds 60s. Kept as one pure
// function (no clock/timer access) so the outbox's scheduling can be proven
// against it directly.

const FIRST_DELAY_MS = 1000;
const MAX_DELAY_MS = 60_000;
/** Each base delay is twice the one before it. */
const GROWTH_FACTOR = 2;
/** The doubled delays before the ceiling: 1s, 2s, 4s, 8s, 16s, 32s. */
const DOUBLED_DELAY_COUNT = 6;
const BASE_DELAYS_MS = [
  ...Array.from(
    { length: DOUBLED_DELAY_COUNT },
    (_unused, step) => FIRST_DELAY_MS * GROWTH_FACTOR ** step,
  ),
  MAX_DELAY_MS,
];
const JITTER_MIN = 0.8;
const JITTER_RANGE = 0.4;

/**
 * @param {number} attemptNumber - 1-based attempt count (1 = first retry).
 * @param {() => number} random - uniform [0, 1) source, defaults to `Math.random`.
 * @returns {number} delay in milliseconds, always <= 60000.
 */
export function computeBackoffDelayMs(attemptNumber, random = Math.random) {
  const index = Math.min(
    Math.max(attemptNumber, 1) - 1,
    BASE_DELAYS_MS.length - 1,
  );
  // `index` is always in [0, BASE_DELAYS_MS.length - 1) by construction
  // above; the `?? MAX_DELAY_MS` fallback only satisfies
  // `noUncheckedIndexedAccess`'s static `T | undefined` and is never
  // actually reached.
  const base = BASE_DELAYS_MS[index] ?? MAX_DELAY_MS;
  const jitterFactor = JITTER_MIN + random() * JITTER_RANGE;
  return Math.min(base * jitterFactor, MAX_DELAY_MS);
}
