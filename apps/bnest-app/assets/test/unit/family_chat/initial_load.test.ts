// Plain Vitest unit coverage for how the room loads its first history page:
// a load that meets a network error or a non-JSON 5xx (a reload landing in a
// Caddy cutover) is retried with bounded, jittered backoff on the room's
// clock, rather than leaving the room at "booting" for good.

import { describe, expect, it, afterEach, beforeEach, vi } from "vitest";
import {
  INITIAL_LOAD_ATTEMPTS,
  loadInitialMessages,
} from "../../../js/family_chat/mount_browser_sync.js";
import { createFakeClock, type FakeClock } from "../../support/fake_clock";
import { asDouble } from "../../support/boundary";

function roomDouble(
  clock: FakeClock,
  failures: number,
): {
  room: {
    clock: FakeClock;
    history: { loadInitial: () => Promise<{ mode: string; newestId: string }> };
    reconnect: { setHighestCommittedId: (id: string) => void };
  };
  state: { attempts: number; highest: string | null };
} {
  const state = { attempts: 0, highest: asDouble<string | null>(null) };
  const room = {
    clock,
    history: {
      loadInitial: () => {
        state.attempts += 1;
        if (state.attempts <= failures) {
          return Promise.reject(
            new SyntaxError(`Unexpected token 'I', "Internal S"...`),
          );
        }
        return Promise.resolve({ mode: "latest", newestId: "7" });
      },
    },
    reconnect: {
      setHighestCommittedId: (id: string) => {
        state.highest = id;
      },
    },
  };
  return { room, state };
}

/** Lets each backoff wait elapse, the way real time would, until `done`. */
async function runClockUntil(
  clock: FakeClock,
  settled: Promise<unknown>,
): Promise<number> {
  let finished = false;
  const isFinished = (): boolean => finished;
  void settled.then(() => {
    finished = true;
  });
  const started = clock.now();
  for (let turn = 0; turn < 200 && !isFinished(); turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn lets the queued work run before the next check, so the turns cannot overlap
    await vi.advanceTimersByTimeAsync(0);
    const due = clock.nextDueAt();
    if (due !== null) clock.advance(due - clock.now());
  }
  return clock.now() - started;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the room's first history load", () => {
  it("retries a failed load and goes on with what the retry returned", async () => {
    const clock = createFakeClock();
    const { room, state } = roomDouble(clock, 2);

    const loading = loadInitialMessages(asDouble<never>(room));
    await runClockUntil(clock, loading);

    expect(await loading).toBe(true);
    expect(state.attempts).toBe(3);
    expect(state.highest).toBe("7");
  });

  it("gives up after a bounded number of attempts inside ten seconds, without rejecting", async () => {
    const clock = createFakeClock();
    const { room, state } = roomDouble(clock, Number.POSITIVE_INFINITY);

    const loading = loadInitialMessages(asDouble<never>(room));
    const waited = await runClockUntil(clock, loading);

    expect(await loading).toBe(false);
    expect(state.attempts).toBe(INITIAL_LOAD_ATTEMPTS);
    expect(state.highest).toBeNull();
    expect(waited).toBeGreaterThan(0);
    expect(waited).toBeLessThanOrEqual(10_000);
  });

  it("does not wait at all when the first attempt works", async () => {
    const clock = createFakeClock();
    const { room, state } = roomDouble(clock, 0);

    expect(await loadInitialMessages(asDouble<never>(room))).toBe(true);
    expect(state.attempts).toBe(1);
    expect(clock.nextDueAt()).toBeNull();
  });
});
