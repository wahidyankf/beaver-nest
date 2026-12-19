// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/family_chat/clock.js`: the system clock
// hands out the real wall-clock time, randomness, and timers.

import { describe, expect, it, vi } from "vitest";
import { createSystemClock } from "../../../js/family_chat/clock.js";

describe("createSystemClock", () => {
  it("reads the wall clock and randomness from the runtime", () => {
    // A fixed system time (epoch milliseconds, 2026-11-10T00:00:00Z) stands in for the wall clock.
    vi.useFakeTimers();
    try {
      const fixedNow = 1_794_268_800_000;
      vi.setSystemTime(fixedNow);
      const clock = createSystemClock();
      expect(clock.now()).toBe(fixedNow);
      const r = clock.random();
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThan(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("schedules and cancels timers", () => {
    vi.useFakeTimers();
    try {
      const clock = createSystemClock();
      let calls = 0;
      const delayMs = 50;
      const handle = clock.setTimer(() => {
        calls += 1;
      }, delayMs);
      vi.advanceTimersByTime(delayMs - 1);
      expect(calls).toBe(0);
      vi.advanceTimersByTime(1);
      expect(calls).toBe(1);
      clock.clearTimer(handle);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clearing a timer stops it from firing", () => {
    vi.useFakeTimers();
    try {
      const clock = createSystemClock();
      let calls = 0;
      const delayMs = 10;
      const wellPastDelayMs = 100;
      const handle = clock.setTimer(() => {
        calls += 1;
      }, delayMs);
      clock.clearTimer(handle);
      vi.advanceTimersByTime(wellPastDelayMs);
      expect(calls).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
