import { asDouble } from "./boundary";

/** The seed a clock's random source starts from when a test names none. */
const DEFAULT_SEED = 42;
// A deterministic stand-in for `family_chat/clock.js`'s `Clock` shape,
// shared by both frontend proof layers: the plain Vitest specs under
// `test/unit/`, and the Gherkin-driven browser room
// (`test/behaviour/support/browser_room.ts`), whose hold-gesture
// and retry timing must advance under the scenario's control rather than
// real wall-clock. `advance` fires every timer due at or before the
// requested offset, in the order they become due, so a callback that
// schedules a further timer (e.g. `outbox.js`'s retry chain) is itself
// re-evaluated within the same `advance` call -- matching how a real
// `setTimeout` chain would resolve across that much wall-clock time.

export interface FakeClock {
  now: () => number;
  random: () => number;
  setTimer: (fn: () => void, delayMs: number) => number;
  // Kept `unknown`, matching `family_chat/clock.js`'s real `Clock.clearTimer`
  // signature exactly -- callers of the shared `Clock` shape never assume a
  // concrete handle type, even though this fake's own handles are numbers.
  clearTimer: (handle: unknown) => void;
  advance: (ms: number) => void;
  /** When the earliest pending timer fires, or `null` when none is pending. */
  nextDueAt: () => number | null;
}

interface ClockState {
  currentTime: number;
  nextHandle: number;
}

interface TimerEntry {
  fireAt: number;
  fn: () => void;
}

// A small deterministic PRNG (the Park-Miller minimal standard generator), not a
// constant: production code like `generateClientMessageId` calls `random()`
// many times per value and relies on successive calls differing (a constant
// `random()` collapses every generated ID to the same string, which silently
// caps a Map keyed by that ID at one entry -- turning any "add N distinct
// items" loop into an infinite one). Deterministic-but-varying keeps
// assertions reproducible without that trap. It needs only integer
// arithmetic, which a double holds exactly here: the largest product is
// below 2^47.
// The generator's modulus, the prime 2^31 - 1.
const LEHMER_MODULUS = 2_147_483_647;
// The generator's multiplier, a primitive root of the modulus.
const LEHMER_MULTIPLIER = 48_271;

function createRandom(seed: number): () => number {
  // The state is an integer from 1 to modulus - 1; any seed is folded into that range.
  let randomState = (Math.abs(Math.trunc(seed)) % (LEHMER_MODULUS - 1)) + 1;
  return function random(): number {
    randomState = (randomState * LEHMER_MULTIPLIER) % LEHMER_MODULUS;
    return (randomState - 1) / (LEHMER_MODULUS - 1);
  };
}

function earliestTimerDue(timers: Map<number, TimerEntry>): number | null {
  let earliest: number | null = null;
  for (const timer of timers.values()) {
    if (earliest === null || timer.fireAt < earliest) {
      earliest = timer.fireAt;
    }
  }
  return earliest;
}

function fireDueTimers(
  clock: ClockState,
  timers: Map<number, TimerEntry>,
  ms: number,
): void {
  const target = clock.currentTime + ms;
  for (;;) {
    let dueHandle: number | null = null;
    let dueAt = Number.POSITIVE_INFINITY;
    for (const [handle, timer] of timers) {
      if (timer.fireAt <= target && timer.fireAt < dueAt) {
        dueAt = timer.fireAt;
        dueHandle = handle;
      }
    }
    if (dueHandle === null) {
      break;
    }
    const timer = timers.get(dueHandle);
    timers.delete(dueHandle);
    clock.currentTime = dueAt;
    timer?.fn();
  }
  clock.currentTime = target;
}

export function createFakeClock(seed = DEFAULT_SEED, startAt = 0): FakeClock {
  const clock: ClockState = { currentTime: startAt, nextHandle: 1 };
  const timers = new Map<number, TimerEntry>();

  return {
    advance(ms) {
      fireDueTimers(clock, timers, ms);
    },
    clearTimer(handle) {
      timers.delete(asDouble<number>(handle));
    },
    nextDueAt: () => earliestTimerDue(timers),
    now: () => clock.currentTime,
    random: createRandom(seed),
    setTimer(fn, delayMs) {
      const handle = clock.nextHandle;
      clock.nextHandle += 1;
      timers.set(handle, { fireAt: clock.currentTime + delayMs, fn });
      return handle;
    },
  };
}
