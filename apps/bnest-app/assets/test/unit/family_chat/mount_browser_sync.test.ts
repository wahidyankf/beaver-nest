// Plain Vitest unit coverage for the catch-up query of
// `js/family_chat/mount_browser_sync.js`: the gap a reconnect fills is asked
// for in pages the server accepts, for as long as the server says there is
// more.

import { describe, expect, it, afterEach, beforeEach, vi } from "vitest";
import {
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
type ServerWithResult = {
  request: (
    _document: string,
    variables: Variables,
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
};

function serverWith(committedIds: number[]): ServerWithResult {
  const asked: Variables[] = [];
  async function request(
    _document: string,
    variables: Variables,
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
    if (variables.limit < 1 || variables.limit > 50) {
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
          nodes,
          hasOlder: true,
          hasNewer: newer.length > nodes.length,
        },
      },
    };
  }
  return { request, asked };
}

function catchUp(request: unknown): FetchMissed {
  let fetchMissed: FetchMissed | null = null;
  const room = {
    request,
    roomSlug: "ruang-keluarga",
    reconnect: {
      bindBrowserCallbacks(callbacks: { fetchMissed: FetchMissed }) {
        fetchMissed = callbacks.fetchMissed;
      },
    },
  };
  bindReconnectCallbacks(asDouble<never>(room), asDouble<never>({}));
  if (!fetchMissed) throw new Error("no catch-up query was bound");
  return fetchMissed;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the reconnect catch-up query", () => {
  it("asks for no more than the server's page size", async () => {
    const { request, asked } = serverWith([11, 12]);

    const missed = await catchUp(request)("10");

    expect(missed.map((message) => message.id)).toEqual(["11", "12"]);
    expect(asked).toEqual([
      { roomSlug: "ruang-keluarga", afterId: "10", limit: MESSAGE_PAGE_SIZE },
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
    const { request, asked } = serverWith([5]);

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

/** A request that fails with bad JSON for as many calls as `failures.left` says, then answers through `request`. */
function failingFirst(
  request: (document: string, variables: Variables) => Promise<FlakyResult>,
  failures: { left: number },
): (document: string, variables: Variables) => Promise<FlakyResult> {
  return (document, variables) => {
    if (failures.left > 0) {
      failures.left -= 1;
      return Promise.reject(new SyntaxError("Unexpected token 'I'"));
    }
    return request(document, variables);
  };
}

/** Lets queued work run, turn by turn, until `isDone` holds or fifty turns pass; each turn moves the fake clock to its next due timer. */
async function runTurns(
  clock: ReturnType<typeof createFakeClock>,
  isDone: () => boolean,
): Promise<void> {
  for (let turn = 0; turn < 50 && !isDone(); turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn lets the queued work run before the next check, so the turns cannot overlap
    await vi.advanceTimersByTimeAsync(0);
    const due = clock.nextDueAt();
    if (due !== null) clock.advance(due - clock.now());
  }
}

describe("the reconnect catch-up query meeting a failing server", () => {
  it("asks again after a backoff, on the room's clock, and returns what the retry got", async () => {
    const clock = createFakeClock();
    const { request, asked } = serverWith([11]);
    const failures = { left: 2 };
    const flaky = failingFirst(request, failures);
    let fetchMissed: FetchMissed | null = null;
    bindReconnectCallbacks(
      asDouble<never>({
        request: flaky,
        clock,
        roomSlug: "ruang-keluarga",
        reconnect: {
          bindBrowserCallbacks(callbacks: { fetchMissed: FetchMissed }) {
            fetchMissed = callbacks.fetchMissed;
          },
        },
      }),
      asDouble<never>({}),
    );

    const missing = asDouble<FetchMissed>(
      present(fetchMissed, "no catch-up query was bound"),
    )("10");
    let done = false;
    const isDone = (): boolean => done;
    void missing.then(() => (done = true));
    await runTurns(clock, isDone);

    expect((await missing).map((message) => message.id)).toEqual(["11"]);
    expect(asked).toHaveLength(1);
    expect(failures.left).toBe(0);
  });
});

describe("attemptInitialSubscribe", () => {
  it("marks the room ready when the subscription join fails", async () => {
    const roomElement = { dataset: asDouble<Record<string, string>>({}) };
    await attemptInitialSubscribe(
      asDouble<never>({ roomSlug: "ruang-keluarga" }),
      asDouble<never>(roomElement),
      asDouble<never>({
        subscribe: () => {
          throw new Error("join failed");
        },
      }),
    );
    expect(roomElement.dataset["connectionState"]).toBe("ready");
  });

  it("leaves the room element alone when the subscription join succeeds", async () => {
    const roomElement = { dataset: asDouble<Record<string, string>>({}) };
    await attemptInitialSubscribe(
      asDouble<never>({ roomSlug: "ruang-keluarga" }),
      asDouble<never>(roomElement),
      asDouble<never>({ subscribe: async () => {} }),
    );
    expect(roomElement.dataset["connectionState"]).toBeUndefined();
  });
});
