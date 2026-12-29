// @vitest-environment happy-dom
//
// Plain Vitest coverage for the browser mount's readiness contract
// (js/family_chat/mount_browser.js): the room says it is ready only once its
// live subscription has joined, and a message committed while that join was in
// flight is rendered once the join completes. A window that stops short of the
// newest message is not filled by the join; its newer pages load on demand. A
// failed join leaves read and send working and shows the banner. The history,
// reconnect and subscription-sync modules run for real; the composer, action,
// diagram and push wiring are replaced, because none of it decides readiness.

import { afterEach, describe, expect, it, vi } from "vitest";
import { mountBrowser } from "../../../js/family_chat/mount_browser.js";
import { INITIAL_LOAD_ATTEMPTS } from "../../../js/family_chat/mount_browser_sync.js";
import { createReconnect } from "../../../js/family_chat/reconnect.js";
import { createFakeClock } from "../../support/fake_clock";
import { asDouble } from "../../support/boundary";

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
}));

/** Turns and microtask hops the settle loop runs, enough for every queued retry. */
const SETTLE_TURNS = 50;
const MICROTASK_HOPS = 10;

interface Committed {
  id: string;
  body: string;
}

interface RoomElements {
  history: HTMLElement;
  input: HTMLTextAreaElement;
  loadOlder: HTMLButtonElement;
  newMessages: HTMLButtonElement;
  offlineBanner: HTMLElement;
  room: HTMLElement;
  send: HTMLButtonElement;
}

// The server's committed messages, as the catch-up query sees them.
interface Harness {
  roomElement: HTMLElement;
  elements: RoomElements;
  room: Record<string, unknown>;
  client: { subscribe: ReturnType<typeof vi.fn> };
  server: Committed[];
  received: string[];
  requests: { count: number };
  clock: ReturnType<typeof createFakeClock>;
}

interface HarnessOptions {
  /** The catch-up query gives up every time. */
  failing?: boolean;
  /** The initial load gives up every time. */
  loadFails?: boolean;
  /** The live join is rejected. */
  joinFails?: boolean;
  /** The rendered window stops short of the newest committed message. */
  windowShort?: boolean;
}

// Resolves the join when the test says so, so the join's duration is the test's to choose.
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolveJoin: (() => void) | null = null;
  const promise = new Promise<void>((resolve) => {
    resolveJoin = resolve;
  });
  return {
    promise,
    resolve: () => {
      resolveJoin?.();
    },
  };
}

// The highest numeric id this room has rendered, as the real store reports it.
function newestOf(ids: ReadonlySet<string>): string | null {
  return [...ids].toSorted((a, b) => Number(a) - Number(b)).at(-1) ?? null;
}

function harness(
  join: Promise<void>,
  options: Readonly<HarnessOptions> = {},
): Harness {
  const {
    failing = false,
    joinFails = false,
    loadFails = false,
    windowShort = false,
  } = options;
  const roomElement = document.createElement("div");
  const elements: RoomElements = {
    history: document.createElement("div"),
    input: document.createElement("textarea"),
    loadOlder: document.createElement("button"),
    newMessages: document.createElement("button"),
    offlineBanner: document.createElement("div"),
    room: roomElement,
    send: document.createElement("button"),
  };
  elements.offlineBanner.hidden = true;
  const server: Committed[] = [{ body: "already here", id: "5" }];
  const rendered = new Set(["5"]);
  const received: string[] = [];
  const requests = { count: 0 };
  const room = {
    clock: createFakeClock(),
    history: {
      loadInitial: async () => {
        if (loadFails) {
          throw new Error("no network");
        }
        return { mode: "latest", newestId: "5" };
      },
    },
    outbox: {
      pauseDrain: () => null,
      reportBrowserEvent: () => null,
      resumeDrain: () => null,
    },
    reconnect: createReconnect({ socketClient: null }),
    request: async (
      _document: string,
      variables: Readonly<{ afterId?: string }>,
    ) => {
      requests.count += 1;
      await Promise.resolve();
      if (failing) {
        throw new Error("no network");
      }
      const nodes = server.filter(
        (message) =>
          variables.afterId === undefined ||
          Number(message.id) > Number(variables.afterId),
      );
      return {
        data: {
          familyChatMessages: { hasNewer: false, hasOlder: false, nodes },
        },
      };
    },
    roomSlug: "ruang-keluarga",
    store: {
      hasNewer: () => windowShort,
      hasRendered: (id: string) => rendered.has(id),
      newestId: () => newestOf(rendered),
      receiveRemoteMessage: async (message: Readonly<Committed>) => {
        rendered.add(message.id);
        received.push(message.id);
      },
    },
  };
  const client = {
    onDisconnect: () => null,
    onReconnect: () => null,
    subscribe: vi.fn(async () => {
      if (joinFails) {
        throw new Error("join failed");
      }
      await join;
    }),
  };
  return {
    client,
    clock: room.clock,
    elements,
    received,
    requests,
    room,
    roomElement,
    server,
  };
}

interface Mounting {
  room: object;
  elements: object;
  client: object;
}

async function mountWith(parts: Readonly<Mounting>): Promise<void> {
  await mountBrowser(
    asDouble<never>(parts.room),
    asDouble<never>(parts.elements),
    {
      subscriptionClient: asDouble<never>(parts.client),
    },
  );
}

// Lets the retries run, turn by turn, until no timer is left pending.
async function settle(
  clock: Readonly<ReturnType<typeof createFakeClock>>,
): Promise<void> {
  for (let turn = 0; turn < SETTLE_TURNS; turn += 1) {
    for (let hop = 0; hop < MICROTASK_HOPS; hop += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- microtask hops must run in order
      await Promise.resolve();
    }
    const due = clock.nextDueAt();
    if (due === null) {
      return;
    }
    clock.advance(due - clock.now());
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("the browser mount: readiness follows the live subscription", () => {
  it("does not mark the room ready while its live subscription is still joining", async () => {
    const join = deferred();
    const h = harness(join.promise);

    const mounted = mountWith(h);
    await vi.waitFor(() => {
      expect(h.client.subscribe).toHaveBeenCalledTimes(1);
    });
    expect(h.roomElement.dataset["connectionState"]).not.toBe("ready");

    join.resolve();
    await mounted;
    expect(h.roomElement.dataset["connectionState"]).toBe("ready");
  });

  it("renders a message committed while the join was in flight, once the join completes", async () => {
    const join = deferred();
    const h = harness(join.promise);

    const mounted = mountWith(h);
    await vi.waitFor(() => {
      expect(h.client.subscribe).toHaveBeenCalledTimes(1);
    });
    h.server.push({ body: "committed during the join", id: "6" });

    join.resolve();
    await mounted;
    await vi.waitFor(() => {
      expect(h.received).toEqual(["6"]);
    });
  });

  it("reports a gap fill that gives up without holding the room back", async () => {
    const h = harness(Promise.resolve(), { failing: true });

    await mountWith(h);
    expect(h.roomElement.dataset["connectionState"]).toBe("ready");

    await settle(h.clock);
    // The fill keeps trying on a growing delay: it never gives up while the banner says the room is behind.
    expect(h.requests.count).toBeGreaterThanOrEqual(INITIAL_LOAD_ATTEMPTS);
    expect(h.received).toEqual([]);
    expect(h.elements.offlineBanner.hidden).toBe(false);
  });

  it("leaves a window that stops short of the newest message alone when the join completes", async () => {
    const join = deferred();
    const h = harness(join.promise, { windowShort: true });

    const mounted = mountWith(h);
    await vi.waitFor(() => {
      expect(h.client.subscribe).toHaveBeenCalledTimes(1);
    });
    h.server.push({ body: "committed during the join", id: "6" });

    join.resolve();
    await mounted;
    await settle(h.clock);
    expect(h.roomElement.dataset["connectionState"]).toBe("ready");
    expect(h.requests.count).toBe(0);
    expect(h.received).toEqual([]);
    expect(h.elements.offlineBanner.hidden).toBe(true);
  });

  it("marks the room ready, keeps read and send working, and shows the banner when the join fails", async () => {
    const h = harness(Promise.resolve(), { joinFails: true });

    await mountWith(h);
    expect(h.client.subscribe).toHaveBeenCalledTimes(1);
    expect(h.roomElement.dataset["connectionState"]).toBe("ready");
    expect(h.elements.input.disabled).toBe(false);
    expect(h.elements.send.disabled).toBe(false);
    expect(h.elements.offlineBanner.hidden).toBe(false);

    await settle(h.clock);
    expect(h.requests.count).toBe(0);
    expect(h.received).toEqual([]);
  });

  it("shows the banner and fetches nothing more when the initial load gives up", async () => {
    const h = harness(Promise.resolve(), { loadFails: true });

    const mounted = mountWith(h);
    await settle(h.clock);
    await mounted;
    expect(h.roomElement.dataset["connectionState"]).toBe("ready");
    expect(h.elements.offlineBanner.hidden).toBe(false);
    expect(h.client.subscribe).toHaveBeenCalledTimes(1);
    expect(h.requests.count).toBe(0);
  });
});
