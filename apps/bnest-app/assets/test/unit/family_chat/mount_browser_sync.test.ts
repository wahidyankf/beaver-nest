// Plain Vitest unit coverage for the catch-up query of
// `js/family_chat/mount_browser_sync.js`: the gap a reconnect fills is asked
// for in pages the server accepts, for as long as the server says there is
// more.

import { describe, expect, it, afterEach, beforeEach, vi } from "vitest";
import {
  JOIN_TIMEOUT_MS,
  attemptInitialSubscribe,
  bindReconnectCallbacks,
} from "../../../js/family_chat/mount_browser_sync.js";
import { createFakeClock } from "../../support/fake_clock";
import { MESSAGE_PAGE_SIZE } from "../../../js/family_chat/page_source.js";
import { asDouble } from "../../support/boundary";

import { present } from "../../support/guards";

interface Variables {
  roomSlug: string;
  afterId?: string;
  limit: number;
}

type FetchMissed = (afterId: string | null) => Promise<{ id: string }[]>;

/** The server's own cursor contract (`BnestApp.FamilyChat.Domain.Cursor`). */
interface ServerWithResult {
  request: (
    _document: string,
    variables: Readonly<Variables>,
  ) => Promise<
    | { data: null; errors: { extensions: { code: string } }[] }
    | {
        data: {
          familyChatMessages: {
            nodes: { id: string }[];
            hasOlder: boolean;
            hasNewer: boolean;
          };
        };
        errors?: never;
      }
  >;
  asked: Variables[];
}

// The server's largest page, and the most turns a test lets the room's work take.
const SERVER_PAGE_LIMIT = 50;
const MAX_TURNS = 50;
// Message ids committed after the browser's last seen id, "10".
const FIRST_MISSED_ID = 11;
const SECOND_MISSED_ID = 12;
// The newest id of a browser that missed nothing.
const UP_TO_DATE_ID = 5;

function serverWith(committedIds: readonly number[]): ServerWithResult {
  const asked: Variables[] = [];
  async function request(
    _document: string,
    variables: Readonly<Variables>,
  ): Promise<
    | { data: null; errors: { extensions: { code: string } }[] }
    | {
        data: {
          familyChatMessages: {
            nodes: { id: string }[];
            hasOlder: boolean;
            hasNewer: boolean;
          };
        };
        errors?: never;
      }
  > {
    await Promise.resolve();
    asked.push(variables);
    if (variables.limit < 1 || variables.limit > SERVER_PAGE_LIMIT) {
      return {
        data: null,
        errors: [{ extensions: { code: "VALIDATION_FAILED" } }],
      };
    }
    const after = Number(variables.afterId ?? 0);
    const newer = committedIds.filter((id) => id > after);
    const nodes = newer
      .slice(0, variables.limit)
      .map((id) => ({ id: String(id) }));
    return {
      data: {
        familyChatMessages: {
          hasNewer: newer.length > nodes.length,
          hasOlder: true,
          nodes,
        },
      },
    };
  }
  return { asked, request };
}

function catchUp(request: unknown): FetchMissed {
  const bound: { fetchMissed: FetchMissed | null } = { fetchMissed: null };
  const room = {
    reconnect: {
      bindBrowserCallbacks(callbacks: Readonly<{ fetchMissed: FetchMissed }>) {
        bound.fetchMissed = callbacks.fetchMissed;
      },
    },
    request,
    roomSlug: "ruang-keluarga",
    store: { hasNewer: () => false, newestId: () => null },
  };
  bindReconnectCallbacks(asDouble<never>(room), asDouble<never>({}));
  return present(bound.fetchMissed, "no catch-up query was bound");
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the reconnect catch-up query", () => {
  it("asks for no more than the server's page size", async () => {
    const { request, asked } = serverWith([FIRST_MISSED_ID, SECOND_MISSED_ID]);

    const missed = await catchUp(request)("10");

    expect(missed.map((message) => message.id)).toEqual(["11", "12"]);
    expect(asked).toEqual([
      { afterId: "10", limit: MESSAGE_PAGE_SIZE, roomSlug: "ruang-keluarga" },
    ]);
  });

  it("keeps paging after the last message it got while the server has newer", async () => {
    const committed = Array.from({ length: 120 }, (_, index) => index + 1);
    const { request, asked } = serverWith(committed);

    const missed = await catchUp(request)(null);

    expect(missed.map((message) => message.id)).toEqual(committed.map(String));
    expect(asked.map((variables) => variables.afterId)).toEqual([
      undefined,
      "50",
      "100",
    ]);
  });

  it("returns nothing when nothing was missed", async () => {
    const { request, asked } = serverWith([UP_TO_DATE_ID]);

    expect(await catchUp(request)("5")).toEqual([]);
    expect(asked).toHaveLength(1);
  });
});

type FlakyResult =
  | { data: null; errors: { extensions: { code: string } }[] }
  | {
      data: {
        familyChatMessages: {
          nodes: { id: string }[];
          hasOlder: boolean;
          hasNewer: boolean;
        };
      };
      errors?: never;
    };

/**
 * A request that fails with bad JSON for its first `failures` calls, then answers through `request`.
 *
 * @param {(document: string, variables: Variables) => Promise<FlakyResult>} request - The request that answers once the failures run out.
 * @param {number} failures - How many calls fail first.
 * @returns {{ flaky: (document: string, variables: Variables) => Promise<FlakyResult>, failuresLeft: () => number }}
 * The flaky request, and how many of its failures are still to come.
 */
function failingFirst(
  request: (
    document: string,
    variables: Readonly<Variables>,
  ) => Promise<FlakyResult>,
  failures: number,
): {
  flaky: (
    document: string,
    variables: Readonly<Variables>,
  ) => Promise<FlakyResult>;
  failuresLeft: () => number;
} {
  let left = failures;
  return {
    failuresLeft: () => left,
    flaky: async (document, variables) => {
      if (left > 0) {
        left -= 1;
        throw new SyntaxError("Unexpected token 'I'");
      }
      return request(document, variables);
    },
  };
}

/**
 * Lets queued work run, turn by turn, until `isDone` holds or fifty turns pass; each turn moves the fake clock to its next due timer.
 *
 * @param {ReturnType<typeof createFakeClock>} clock - The fake clock the room runs on.
 * @param {() => boolean} isDone - Reports whether the awaited work has finished.
 */
async function runTurns(
  clock: Readonly<ReturnType<typeof createFakeClock>>,
  isDone: () => boolean,
): Promise<void> {
  for (let turn = 0; turn < MAX_TURNS && !isDone(); turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn lets the queued work run before the next check, so the turns cannot overlap
    await vi.advanceTimersByTimeAsync(0);
    const due = clock.nextDueAt();
    if (due !== null) {
      clock.advance(due - clock.now());
    }
  }
}

describe("the reconnect catch-up query meeting a failing server", () => {
  it("asks again after a backoff, on the room's clock, and returns what the retry got", async () => {
    const clock = createFakeClock();
    const { request, asked } = serverWith([FIRST_MISSED_ID]);
    const failures = 2;
    const { flaky, failuresLeft } = failingFirst(request, failures);
    let fetchMissed: FetchMissed | null = null;
    bindReconnectCallbacks(
      asDouble<never>({
        clock,
        reconnect: {
          bindBrowserCallbacks(
            callbacks: Readonly<{ fetchMissed: FetchMissed }>,
          ) {
            ({ fetchMissed } = callbacks);
          },
        },
        request: flaky,
        roomSlug: "ruang-keluarga",
        store: { hasNewer: () => false, newestId: () => null },
      }),
      asDouble<never>({}),
    );

    const missing = asDouble<FetchMissed>(
      present(fetchMissed, "no catch-up query was bound"),
    )("10");
    let done = false;
    const isDone = (): boolean => done;
    const arrival = (async (): Promise<Awaited<typeof missing>> => {
      const messages = await missing;
      done = true;
      return messages;
    })();
    await runTurns(clock, isDone);

    const arrived = await arrival;
    expect(arrived.map((message) => message.id)).toEqual(["11"]);
    expect(asked).toHaveLength(1);
    expect(failuresLeft()).toBe(0);
  });
});

/**
 * A room double for the join: a clock to bound it with, and a store that has nothing rendered.
 * @param {Readonly<ReturnType<typeof createFakeClock>>} clock
 * @returns {never} the double, typed as the room
 */
function joinRoom(clock: Readonly<ReturnType<typeof createFakeClock>>): never {
  return asDouble<never>({
    clock,
    roomSlug: "ruang-keluarga",
    store: { hasNewer: () => false, newestId: () => null },
  });
}

describe("attemptInitialSubscribe", () => {
  it("reports a failed join as false", async () => {
    const joined = await attemptInitialSubscribe(
      joinRoom(createFakeClock()),
      asDouble<never>({
        subscribe: () => {
          throw new Error("join failed");
        },
      }),
    );
    expect(joined).toBe(false);
  });

  it("reports a successful join as true", async () => {
    const joined = await attemptInitialSubscribe(
      joinRoom(createFakeClock()),
      asDouble<never>({
        subscribe: async () => {
          // The subscription double delivers nothing.
        },
      }),
    );
    expect(joined).toBe(true);
  });

  it("reports a join that never settles as false once the join timeout passes", async () => {
    const clock = createFakeClock();
    const pending = attemptInitialSubscribe(
      joinRoom(clock),
      asDouble<never>({
        subscribe: async () => {
          await new Promise<void>(() => {
            // A join that never settles.
          });
        },
      }),
    );
    clock.advance(JOIN_TIMEOUT_MS);
    expect(await pending).toBe(false);
  });
});
