// @vitest-environment happy-dom
//
// Plain Vitest coverage for the gaps a live join leaves (js/family_chat/mount_browser.js and mount_browser_sync.js),
// run with the real store, history, reconnect and sync modules. A message committed while the room is joining, or
// while the live feed is down, is fetched once the room can take it, without moving the room's cursor past a message
// it has not fetched, and without loading pages into a window that stops short of the newest message.

import { describe, expect, it, vi } from "vitest";
import { mountBrowser } from "../../../js/family_chat/mount_browser.js";
import { createHistory } from "../../../js/family_chat/history.js";
import { MESSAGE_PAGE_SIZE } from "../../../js/family_chat/page_source.js";
import { createRealStore } from "../../../js/family_chat/real_store.js";
import { createReconnect } from "../../../js/family_chat/reconnect.js";
import {
  JOIN_TIMEOUT_MS,
  reachedBottom,
} from "../../../js/family_chat/mount_browser_sync.js";
import { createFakeClock } from "../../support/fake_clock";
import { asDouble, must } from "../../support/boundary";

vi.mock("../../../js/family_chat/push_ux.js", () => ({
  wirePushControls: () => null,
}));
vi.mock("../../../js/family_chat/mount_browser_composer.js", () => ({
  renderResumedPendingMessages: () => null,
  wireComposer: () => null,
}));
vi.mock("../../../js/family_chat/mount_browser_actions.js", () => ({
  wireMessageActions: () => null,
}));
vi.mock("../../../js/family_chat/mount_browser_reply_strip.js", () => ({
  wireReplyStrip: () => null,
}));
vi.mock("../../../js/family_chat/mount_browser_jump.js", () => ({
  wireQuoteJump: () => null,
}));
vi.mock("../../../js/diagrams/mermaid_diagrams.js", () => ({
  observeDiagrams: () => ({ disconnect: () => null }),
}));
vi.mock("../../../js/scroll_follow.js", () => ({
  createBottomFollower: () => ({ dispose: () => null }),
  scrollToNewest: () => null,
}));

/** Microtask turns one flush lets run, so a chain of awaited steps reaches its next timer. */
const MICROTASK_HOPS = 200;
/** Settle steps: each one moves the fake clock to its next due timer. */
const SETTLE_TURNS = 80;
/** Consecutive turns with no timer due before the room counts as settled. A long chain of merges needs several. */
const QUIET_TURNS = 3;

// The message ids, page counts and retry counts the cases are built from.
const FIRST_ID = 1;
const LOADED_ID = 5;
const LATE_ID = 6;
const LIVE_ID = 7;
const LAST_READ_ID = "1";
const PAGE = MESSAGE_PAGE_SIZE;
const WINDOW_EXTRA = 5;
const PAGES = 3;
const MISSED_PAGES = 2;
const EXTRA_MISSED = 3;
const RETRIED = 2;
// The retry delays come from computeBackoffDelayMs: the first doubled delay is 1 s and the second 2 s, each jittered
// within [0.8, 1.2]. So the first retry waits at most 1.2 s, and the second waits at least 1.6 s.
const FIRST_RETRY_MAX_MS = 1200;
const SECOND_RETRY_MIN_MS = 1600;

interface Committed {
  attachmentIds: readonly string[];
  body: string;
  committedAt: string;
  id: string;
  insertedAt: string;
  replyTo: null;
  senderDisplayName: string;
  senderId: string;
  senderKind: string;
}

function committed(id: number): Committed {
  return {
    attachmentIds: [],
    body: `message ${id}`,
    committedAt: "2026-12-29T00:00:00Z",
    id: String(id),
    insertedAt: "2026-12-29T00:00:00Z",
    replyTo: null,
    senderDisplayName: "Ayah",
    senderId: "u-ayah",
    senderKind: "user",
  };
}

function idsUpTo(last: number): number[] {
  return Array.from({ length: last }, (_, index) => index + FIRST_ID);
}

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}

function deferred(): Deferred {
  const gate: { resolve: (() => void) | null } = { resolve: null };
  const promise = new Promise<void>((resolve) => {
    gate.resolve = resolve;
  });
  return {
    promise,
    resolve: () => {
      gate.resolve?.();
    },
  };
}

/** A join that never settles. */
async function neverSettles(): Promise<void> {
  await new Promise<void>(() => {
    // Nothing resolves it: the room must give up on it by the clock.
  });
}

function roleElement(role: string): HTMLElement {
  return must(
    document.querySelector<HTMLElement>(`[data-role="${role}"]`),
    role,
  );
}

interface RoomElements {
  empty: HTMLElement;
  history: HTMLElement;
  input: HTMLElement;
  list: HTMLElement;
  liveRegion: HTMLElement;
  loadOlder: HTMLElement;
  newMessages: HTMLElement;
  offlineBanner: HTMLElement;
  room: HTMLElement;
  scrollAnchor: HTMLElement;
  send: HTMLElement;
}

function mountDom(): RoomElements {
  document.body.innerHTML = `
    <main data-role="family-chat-room">
      <p data-role="family-chat-offline-banner" hidden></p>
      <div data-role="family-chat-history">
        <button data-role="family-chat-load-older"></button>
        <p data-role="family-chat-empty"></p>
        <ol data-role="family-chat-message-list"></ol>
        <span data-role="family-chat-scroll-anchor"></span>
      </div>
      <button data-role="family-chat-new-messages"></button>
      <p data-role="family-chat-live-region"></p>
      <textarea data-role="family-chat-input"></textarea>
      <button data-role="family-chat-send"></button>
    </main>`;
  return {
    empty: roleElement("family-chat-empty"),
    history: roleElement("family-chat-history"),
    input: roleElement("family-chat-input"),
    list: roleElement("family-chat-message-list"),
    liveRegion: roleElement("family-chat-live-region"),
    loadOlder: roleElement("family-chat-load-older"),
    newMessages: roleElement("family-chat-new-messages"),
    offlineBanner: roleElement("family-chat-offline-banner"),
    room: roleElement("family-chat-room"),
    scrollAnchor: roleElement("family-chat-scroll-anchor"),
    send: roleElement("family-chat-send"),
  };
}

interface PageRequest {
  afterId?: string | null;
  beforeId?: string | null;
  limit: number;
}

interface Page {
  hasNewer: boolean;
  hasOlder: boolean;
  nodes: Committed[];
}

// The server's answer to one page request, over the messages it holds.
function pageOf(
  messages: readonly Readonly<Committed>[],
  request: Readonly<PageRequest>,
): Page {
  const { afterId, beforeId, limit } = request;
  if (typeof afterId === "string") {
    const after = messages.filter((m) => Number(m.id) > Number(afterId));
    return {
      hasNewer: after.length > limit,
      hasOlder: false,
      nodes: after.slice(0, limit),
    };
  }
  if (typeof beforeId === "string") {
    const before = messages.filter((m) => Number(m.id) < Number(beforeId));
    return {
      hasNewer: false,
      hasOlder: before.length > limit,
      nodes: before.slice(-limit),
    };
  }
  return {
    hasNewer: false,
    hasOlder: messages.length > limit,
    nodes: messages.slice(-limit),
  };
}

// Lets every queued microtask run, so a chain of awaited steps reaches its next timer. Real timers are never used.
async function flush(hops = MICROTASK_HOPS): Promise<void> {
  if (hops <= 0) {
    return;
  }
  await Promise.resolve();
  return flush(hops - 1);
}

// Lets the room's queued work run, turn by turn, until no timer is left pending or the turns run out.
async function settleRoom(
  clock: Readonly<ReturnType<typeof createFakeClock>>,
  turns = SETTLE_TURNS,
  quietTurns = 0,
): Promise<void> {
  if (turns <= 0 || quietTurns >= QUIET_TURNS) {
    return;
  }
  await flush();
  const due = clock.nextDueAt();
  if (due === null) {
    return settleRoom(clock, turns - 1, quietTurns + 1);
  }
  clock.advance(due - clock.now());
  return settleRoom(clock, turns - 1, 0);
}

interface Options {
  /** The newest message the member has read; the room opens on the window after it. */
  lastRead?: string;
  /** Every committed message the server holds at the start. */
  committedIds: readonly number[];
}

interface RoomHarness {
  cancellations: { count: number };
  reconnectOnly: () => void;
  scrollToBottom: () => Promise<void>;
  openSubscriptions: () => number;
  subscribeTimes: number[];
  client: {
    onDisconnect: () => null;
    onReconnect: (handler: () => void) => void;
    subscribe: ReturnType<typeof vi.fn>;
  };
  clock: ReturnType<typeof createFakeClock>;
  elements: RoomElements;
  flags: {
    failReads: boolean;
    historyGate: Promise<void> | null;
    readGate: Promise<void> | null;
    readQueue: Promise<void>[];
  };
  history: ReturnType<typeof createHistory>;
  joins: (() => Promise<void>)[];
  live: (message: Readonly<Committed>) => void;
  mounted: () => Promise<void>;
  reconnect: () => Promise<void>;
  reconnectHandlers: () => number;
  rendered: () => (string | undefined)[];
  requests: (string | null)[];
  server: Committed[];
  settle: () => Promise<void>;
  store: ReturnType<typeof createRealStore>;
  subscribeCalls: { count: number };
}

function mountRoom(options: Readonly<Options>): RoomHarness {
  const elements = mountDom();
  const server: Committed[] = options.committedIds.map(committed);
  const clock = createFakeClock();
  const joins: (() => Promise<void>)[] = [];
  const requests: (string | null)[] = [];
  const reconnects: (() => void)[] = [];
  const subscribeCalls = { count: 0 };
  const subscribeTimes: number[] = [];
  const subscriptions = new Set<object>();
  const cancellations = { count: 0 };
  const flags: {
    failReads: boolean;
    historyGate: Promise<void> | null;
    readGate: Promise<void> | null;
    readQueue: Promise<void>[];
  } = {
    failReads: false,
    historyGate: null,
    readGate: null,
    readQueue: [],
  };
  let liveHandler: ((raw: unknown) => void) | null = null;
  const store = createRealStore({
    currentUserId: "u-me",
    elements:
      asDouble<Parameters<typeof createRealStore>[0]["elements"]>(elements),
    roomSlug: "ruang-keluarga",
  });
  const history = createHistory({
    fetchPage: async (cursor) => {
      // The page is taken from the server when it is asked for, and handed back once the gate lets it through.
      const page = pageOf(server, cursor);
      if (flags.historyGate) {
        await flags.historyGate;
      }
      return page;
    },
    readMarker: {
      forget: (): void => {
        // Nothing is forgotten in these cases.
      },
      lastReadId: () => options.lastRead ?? null,
      remember: (): void => {
        // Nothing is remembered in these cases.
      },
    },
    store: asDouble<Parameters<typeof createHistory>[0]["store"]>(store),
  });
  const client = {
    onDisconnect: () => null,
    onReconnect: (handler: () => void): void => {
      reconnects.push(handler);
    },
    subscribe: vi.fn(
      async (
        _query: unknown,
        _variables: unknown,
        handler: (raw: unknown) => void,
      ) => {
        subscribeCalls.count += 1;
        subscribeTimes.push(clock.now());
        liveHandler = handler;
        const step = joins.shift();
        await (step ? step() : Promise.resolve());
        const subscription = {
          unsubscribe: (): void => {
            subscriptions.delete(subscription);
            cancellations.count += 1;
          },
        };
        subscriptions.add(subscription);
        return subscription;
      },
    ),
  };
  const room = {
    clock,
    history,
    outbox: {
      pauseDrain: () => null,
      reportBrowserEvent: () => null,
      resumeDrain: () => null,
    },
    push: {},
    reconnect: createReconnect({ socketClient: null }),
    request: async (_document: string, variables: Readonly<PageRequest>) => {
      requests.push(variables.afterId ?? null);
      // Each queued gate holds one request, in the order the requests are made; the rest wait on readGate.
      const gate = flags.readQueue.shift() ?? flags.readGate;
      if (gate) {
        await gate;
      }
      if (flags.failReads) {
        throw new Error("no network");
      }
      return { data: { familyChatMessages: pageOf(server, variables) } };
    },
    roomSlug: "ruang-keluarga",
    store,
    userId: "u-me",
  };
  return {
    cancellations,
    client,
    clock,
    elements,
    flags,
    history,
    joins,
    live: (message: Readonly<Committed>): void => {
      if (liveHandler) {
        liveHandler({ data: { familyChatMessageCommitted: message } });
      }
    },
    mounted: async (): Promise<void> => {
      await mountBrowser(asDouble<never>(room), asDouble<never>(elements), {
        subscriptionClient: asDouble<never>(client),
      });
    },
    openSubscriptions: (): number => subscriptions.size,
    reconnect: async (): Promise<void> => {
      for (const reconnectNow of reconnects) {
        reconnectNow();
      }
      await settleRoom(clock);
    },
    reconnectHandlers: (): number => reconnects.length,
    reconnectOnly: (): void => {
      // The reconnect's own callbacks, without letting the clock run on.
      for (const reconnectNow of reconnects) {
        reconnectNow();
      }
    },
    rendered: (): (string | undefined)[] =>
      [...elements.list.querySelectorAll<HTMLElement>("[data-message-id]")].map(
        (row) => row.dataset["messageId"],
      ),
    requests,
    scrollToBottom: async (): Promise<void> => {
      await reachedBottom(asDouble<never>(room));
    },
    server,
    settle: async (): Promise<void> => {
      await settleRoom(clock);
    },
    store,
    subscribeCalls,
    subscribeTimes,
  };
}

describe("a message committed around the live join", () => {
  // @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message that arrives early is shown in its server order
  it("is placed in server-id order even when a live arrival beats its catch-up", async () => {
    const room = mountRoom({ committedIds: [LOADED_ID] });
    const join = deferred();
    room.joins.push(async () => {
      await join.promise;
    });
    const gate = deferred();
    const mounted = room.mounted();
    await flush();
    room.server.push(committed(LATE_ID));
    room.flags.readGate = gate.promise;

    join.resolve();
    await mounted;
    room.live(committed(LIVE_ID));
    gate.resolve();
    await room.settle();

    expect(room.rendered()).toEqual([
      String(LOADED_ID),
      String(LATE_ID),
      String(LIVE_ID),
    ]);
    expect(room.store.newestId()).toBe(String(LIVE_ID));
  });

  // @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A missed message is still fetched after its catch-up fails
  it("keeps the cursor before a missed message when its catch-up fails, so its retry fetches it", async () => {
    const room = mountRoom({ committedIds: [LOADED_ID] });
    room.flags.failReads = true;
    const mounted = room.mounted();
    await flush();
    room.server.push(committed(LATE_ID));
    await mounted;
    room.live(committed(LIVE_ID));
    await room.settle();
    expect(room.elements.offlineBanner.hidden).toBe(false);

    room.flags.failReads = false;
    await room.reconnect();

    expect(room.rendered()).toEqual([
      String(LOADED_ID),
      String(LATE_ID),
      String(LIVE_ID),
    ]);
    expect(room.requests).toContain(String(LOADED_ID));
    expect(room.elements.offlineBanner.hidden).toBe(true);
  });

  // @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Reaching the newest message during the join still fills the gap
  it("is caught up when the window reaches its newest message during the join", async () => {
    const room = mountRoom({
      committedIds: idsUpTo(PAGE + WINDOW_EXTRA),
      lastRead: LAST_READ_ID,
    });
    const join = deferred();
    room.joins.push(async () => {
      await join.promise;
    });
    const mounted = room.mounted();
    await flush();
    await room.history.reportScrolledToBottom();
    const posted = committed(PAGE + WINDOW_EXTRA + 1);
    room.server.push(posted);

    join.resolve();
    await mounted;
    await room.settle();

    expect(room.rendered()).toContain(posted.id);
  });

  // @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A join that never settles leaves the room usable and joins again
  it("makes the room usable and retries when the live join never settles", async () => {
    const room = mountRoom({ committedIds: [LOADED_ID] });
    room.joins.push(neverSettles);
    const mounted = room.mounted();
    await flush();
    room.clock.advance(JOIN_TIMEOUT_MS);
    await mounted;

    expect(room.elements.room.dataset["connectionState"]).toBe("ready");
    expect(room.elements.offlineBanner.hidden).toBe(false);
    expect(room.reconnectHandlers()).toBeGreaterThan(0);

    room.server.push(committed(LATE_ID));
    await room.settle();

    expect(room.subscribeCalls.count).toBeGreaterThanOrEqual(RETRIED);
    expect(room.rendered()).toEqual([String(LOADED_ID), String(LATE_ID)]);
    expect(room.elements.offlineBanner.hidden).toBe(true);
  });

  // @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The offline banner clears once the room has caught up
  it("retries a failed join until it succeeds, then catches up and clears the banner", async () => {
    const room = mountRoom({ committedIds: [LOADED_ID] });
    room.joins.push(async () => {
      throw new Error("join failed");
    });
    await room.mounted();
    expect(room.elements.offlineBanner.hidden).toBe(false);

    room.server.push(committed(LATE_ID));
    await room.settle();

    expect(room.rendered()).toEqual([String(LOADED_ID), String(LATE_ID)]);
    expect(room.elements.offlineBanner.hidden).toBe(true);
  });

  it("does not overwrite an auth-expired room with ready when its join completes", async () => {
    const room = mountRoom({ committedIds: [LOADED_ID] });
    const join = deferred();
    room.joins.push(async () => {
      await join.promise;
    });
    const mounted = room.mounted();
    await flush();
    room.elements.room.dataset["connectionState"] = "auth-expired";

    join.resolve();
    await mounted;

    expect(room.elements.room.dataset["connectionState"]).toBe("auth-expired");
  });

  it("loads nothing into a window that stops short of the newest message on reconnect", async () => {
    const room = mountRoom({
      committedIds: idsUpTo(PAGE + WINDOW_EXTRA),
      lastRead: LAST_READ_ID,
    });
    await room.mounted();
    const before = room.rendered();
    room.server.push(committed(PAGE + WINDOW_EXTRA + 1));

    await room.reconnect();

    expect(room.rendered()).toEqual(before);
    expect(room.requests).toEqual([]);
  });

  it("inserts nothing older than the newest page after a jump to the newest page and a reconnect", async () => {
    const total = PAGE * PAGES;
    const room = mountRoom({
      committedIds: idsUpTo(total),
      lastRead: LAST_READ_ID,
    });
    await room.mounted();
    room.elements.newMessages.click();
    await room.settle();
    const latest = room.rendered();

    await room.reconnect();

    expect(room.rendered()).toEqual(latest);
    expect(latest[0]).toBe(String(total - PAGE + 1));
    expect(room.requests.every((afterId) => afterId === String(total))).toBe(
      true,
    );
  });

  it("fills every page of messages missed while the socket was down, in order", async () => {
    const room = mountRoom({ committedIds: idsUpTo(LOADED_ID) });
    await room.mounted();
    const missed = PAGE * MISSED_PAGES + EXTRA_MISSED;
    for (let index = 0; index < missed; index += 1) {
      room.server.push(committed(LOADED_ID + 1 + index));
    }

    await room.reconnect();

    expect(room.rendered()).toEqual(idsUpTo(LOADED_ID + missed).map(String));
  });
});

async function rejectJoin(): Promise<void> {
  throw new Error("join failed");
}

describe("a join that is retried, or that answers after its timeout", () => {
  it("retries a failed join with growing delays until it succeeds", async () => {
    // @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A failed join is retried with growing delays until it succeeds
    const room = mountRoom({ committedIds: [LOADED_ID] });
    room.joins.push(rejectJoin, rejectJoin);
    await room.mounted();
    await room.settle();

    const [first, second, third] = room.subscribeTimes;
    expect(room.subscribeTimes).toHaveLength(RETRIED + 1);
    const firstDelay = (second ?? 0) - (first ?? 0);
    const secondDelay = (third ?? 0) - (second ?? 0);
    expect(firstDelay).toBeLessThanOrEqual(FIRST_RETRY_MAX_MS);
    expect(secondDelay).toBeGreaterThanOrEqual(SECOND_RETRY_MIN_MS);
    expect(secondDelay).toBeGreaterThan(firstDelay);
    expect(room.elements.offlineBanner.hidden).toBe(true);
  });

  it("cancels a late join after its timeout, leaving one live subscription", async () => {
    // @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A late join after a timeout leaves no second live subscription open
    const room = mountRoom({ committedIds: [LOADED_ID] });
    const late = deferred();
    room.joins.push(async () => {
      await late.promise;
    });
    const mounted = room.mounted();
    await flush();
    room.clock.advance(JOIN_TIMEOUT_MS);
    await mounted;
    expect(room.elements.room.dataset["connectionState"]).toBe("ready");

    await room.settle();
    expect(room.openSubscriptions()).toBe(1);

    late.resolve();
    await room.settle();
    expect(room.cancellations.count).toBe(1);
    expect(room.openSubscriptions()).toBe(1);
  });

  it("keeps the subscription of a join that answers in time", async () => {
    const room = mountRoom({ committedIds: [LOADED_ID] });
    await room.mounted();

    expect(room.openSubscriptions()).toBe(1);
    expect(room.cancellations.count).toBe(0);
  });
});

describe("the cursor and the recovery paths", () => {
  it("catches up from the last message the feed delivered, not from one the member sent over HTTP", async () => {
    const room = mountRoom({ committedIds: [LOADED_ID] });
    await room.mounted();
    await room.settle();

    // The socket drops. Another member's message is committed while it is down, and the member's own message goes over HTTP.
    room.server.push(committed(LATE_ID), committed(LIVE_ID));
    room.store.renderPending(
      asDouble<never>({
        body: "Mine",
        clientMessageId: "client-1",
        senderDisplayName: "Ayah",
        senderId: "u-me",
      }),
    );
    room.store.reconcile("client-1", asDouble<never>(committed(LIVE_ID)));
    await room.reconnect();

    expect(room.requests).not.toContain(String(LIVE_ID));
    expect(room.rendered()).toEqual([
      String(LOADED_ID),
      String(LATE_ID),
      String(LIVE_ID),
    ]);
  });

  it("catches up once a page still loading when the join lands reaches the newest message", async () => {
    const room = mountRoom({
      committedIds: idsUpTo(PAGE + WINDOW_EXTRA),
      lastRead: LAST_READ_ID,
    });
    const join = deferred();
    room.joins.push(async () => {
      await join.promise;
    });
    const mounted = room.mounted();
    await flush();

    // The member reaches the bottom: the newer page is served now, and held on its way back.
    const pageGate = deferred();
    room.flags.historyGate = pageGate.promise;
    const reaching = room.scrollToBottom();
    await flush();

    // The join lands while that page is in flight, and a message is committed after the page was served.
    join.resolve();
    await mounted;
    const posted = committed(PAGE + WINDOW_EXTRA + 1);
    room.server.push(posted);
    pageGate.resolve();
    await reaching;
    await room.settle();

    expect(room.rendered()).toContain(posted.id);
  });

  it("retries a catch-up that failed, without waiting for a reconnect", async () => {
    const room = mountRoom({ committedIds: [LOADED_ID] });
    room.flags.failReads = true;
    const mounted = room.mounted();
    await flush();
    room.server.push(committed(LATE_ID));
    await mounted;
    await room.settle();
    expect(room.elements.offlineBanner.hidden).toBe(false);

    room.flags.failReads = false;
    await room.settle();

    expect(room.rendered()).toEqual([String(LOADED_ID), String(LATE_ID)]);
    expect(room.elements.offlineBanner.hidden).toBe(true);
  });

  it("shows the banner when the resubscribe after a reconnect fails, and joins again until the feed is live", async () => {
    const room = mountRoom({ committedIds: [LOADED_ID] });
    await room.mounted();
    room.joins.push(async () => {
      throw new Error("the join was refused");
    });

    room.reconnectOnly();
    await flush();
    expect(room.elements.offlineBanner.hidden).toBe(false);

    await room.settle();
    expect(room.elements.offlineBanner.hidden).toBe(true);
    room.live(committed(LIVE_ID));
    await room.settle();
    expect(room.rendered()).toEqual([String(LOADED_ID), String(LIVE_ID)]);
  });

  it("does not let a catch-up started for an older gap close the gap a newer join opened", async () => {
    const room = mountRoom({ committedIds: [LOADED_ID] });
    // The first catch-up, for the gap the first join opened, is held until the test lets it finish.
    const olderCatchUp = deferred();
    room.flags.readQueue.push(olderCatchUp.promise);
    const newerGap = deferred();
    room.flags.readGate = newerGap.promise;
    await room.mounted();
    await room.settle();

    // A reconnect opens a newer gap. Its catch-up waits on the gate the test holds for it.
    await room.reconnect();

    // The older catch-up finishes now, with nothing new to bring back.
    olderCatchUp.resolve();
    await room.settle();

    // While the newer gap is still open, a commit the feed delivers does not move the cursor past the commit the room
    // has not fetched yet.
    room.server.push(committed(LATE_ID), committed(LIVE_ID));
    room.live(committed(LIVE_ID));
    await room.settle();

    // The socket drops and comes back. The catch-up must resume from the last message the room holds in order, and so
    // bring back the commit it missed.
    const reconnected = deferred();
    room.flags.readGate = reconnected.promise;
    await room.reconnect();
    reconnected.resolve();
    await room.settle();

    expect(room.rendered()).toEqual([
      String(LOADED_ID),
      String(LATE_ID),
      String(LIVE_ID),
    ]);
  });
});

describe("join retries and the live subscription", () => {
  it("keeps one retry pending: a reconnect whose join also fails does not add a second retry chain", async () => {
    const room = mountRoom({ committedIds: [LOADED_ID] });
    room.joins.push(async () => {
      throw new Error("the join was refused");
    });
    await room.mounted();
    room.joins.push(async () => {
      throw new Error("the join was refused");
    });

    room.reconnectOnly();
    await flush();
    await room.settle();

    expect(room.openSubscriptions()).toBe(1);
  });

  it("replaces the live subscription when a join after a reconnect succeeds", async () => {
    const room = mountRoom({ committedIds: [LOADED_ID] });
    await room.mounted();
    expect(room.openSubscriptions()).toBe(1);

    await room.reconnect();

    expect(room.openSubscriptions()).toBe(1);
    expect(room.cancellations.count).toBe(1);
  });

  it("shows the offline banner while the fetch after a reconnect fails, and clears it once the room has caught up", async () => {
    const room = mountRoom({ committedIds: [LOADED_ID] });
    await room.mounted();
    await room.settle();
    room.server.push(committed(LATE_ID));

    room.flags.failReads = true;
    await room.reconnect();
    expect(room.elements.offlineBanner.hidden).toBe(false);

    room.flags.failReads = false;
    await room.settle();

    expect(room.rendered()).toEqual([String(LOADED_ID), String(LATE_ID)]);
    expect(room.elements.offlineBanner.hidden).toBe(true);
  });

  it("does not show the offline banner for a catch-up that failed after a newer gap had closed", async () => {
    const room = mountRoom({ committedIds: [LOADED_ID] });
    const olderCatchUp = deferred();
    room.flags.readQueue.push(olderCatchUp.promise);
    const newerCatchUp = deferred();
    room.flags.readGate = newerCatchUp.promise;
    await room.mounted();
    await room.settle();

    await room.reconnect();
    newerCatchUp.resolve();
    await room.settle();
    expect(room.elements.offlineBanner.hidden).toBe(true);

    room.flags.failReads = true;
    olderCatchUp.resolve();
    await room.settle();

    expect(room.elements.offlineBanner.hidden).toBe(true);
  });
});
