// @vitest-environment happy-dom
//
// Integration coverage for the live-join scenarios of family_chat.feature (BN-FAM-39 to BN-FAM-45). The production
// subscription client and the browser mount run against the server double's socket. The test decides, join by join,
// whether a live join answers, fails, or is held. The room's own timers run on a manual clock, and the waits below
// advance it, so each retry, catch-up give-up and join timeout happens when the room reaches it.

import { describe, expect, it, vi } from "vitest";
import { createHistory } from "../../../js/family_chat/history.js";
import { createSubscriptionClient } from "../../../js/family_chat/graphql.js";
import { mountBrowser } from "../../../js/family_chat/mount_browser.js";
import { familyChatMessagesQuery } from "../../../js/family_chat/operations.js";
import {
  MESSAGE_PAGE_SIZE,
  messagesPageOf,
} from "../../../js/family_chat/page_source.js";
import { createRealStore } from "../../../js/family_chat/real_store.js";
import { createReconnect } from "../../../js/family_chat/reconnect.js";
import { createGraphqlServer } from "../../support/graphql_server";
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

const ROOM = "ruang-keluarga";
const CONTROL_TOPIC = "__absinthe__:control";
// The first retry waits at most 1.2 s (1 s, jittered by at most 20%), and the second at least 1.6 s (2 s, jittered
// by at least 20%): see computeBackoffDelayMs.
const FIRST_RETRY_MAX_MS = 1200;
const SECOND_RETRY_MIN_MS = 1600;
// The manual clock moves in steps this size; a delay is measured to within one step.
const STEP_MS = 50;
// The most manual time one wait may take before it is a failure.
const WAIT_LIMIT_MS = 60_000;
// The clock's random source: the middle of the jitter range.
const MIDPOINT_RANDOM = 0.5;
const FIRST_ATTEMPT = 1;
const RETRIES_BEFORE_SUCCESS = 2;
const ATTEMPTS_NEEDED = 3;
// A subscription that was opened and then cancelled, plus the one that stays open.
// Messages beyond one page, so a resumed window stops short of the newest message.
const UNREAD_EXTRA = 5;
const visitor = { displayName: "You", id: "test-user-live-join-visitor" };
const ayah = { displayName: "Ayah", id: "test-user-live-join-ayah" };

type JoinOutcome =
  | { kind: "ok" }
  | { kind: "fail" }
  | { kind: "hold"; until: Promise<void> };

const OK: JoinOutcome = { kind: "ok" };

interface PendingTimer {
  readonly due: number;
  readonly fn: () => void;
  readonly id: number;
}

// The earliest timer due by `now`, if any.
function dueTimer(
  timers: readonly PendingTimer[],
  now: number,
): PendingTimer | undefined {
  let earliest: PendingTimer | undefined;
  for (const timer of timers) {
    if (
      timer.due <= now &&
      (earliest === undefined || timer.due < earliest.due)
    ) {
      earliest = timer;
    }
  }
  return earliest;
}

interface ManualClock {
  readonly advance: (ms: number) => void;
  readonly clearTimer: (handle: unknown) => void;
  readonly now: () => number;
  readonly random: () => number;
  readonly setTimer: (fn: () => void, delayMs: number) => number;
}

// A clock the test moves: timers fire, in due order, as it advances.
function manualClock(): ManualClock {
  let current = 0;
  let nextId = 1;
  const timers: PendingTimer[] = [];
  return {
    advance(ms: number): void {
      current += ms;
      for (
        let due = dueTimer(timers, current);
        due !== undefined;
        due = dueTimer(timers, current)
      ) {
        timers.splice(timers.indexOf(due), 1);
        due.fn();
      }
    },
    clearTimer(handle: unknown): void {
      const index = timers.findIndex((timer) => timer.id === handle);
      if (index !== -1) {
        timers.splice(index, 1);
      }
    },
    now: () => current,
    random: () => MIDPOINT_RANDOM,
    setTimer(fn: () => void, delayMs: number): number {
      const id = nextId;
      nextId += 1;
      timers.push({ due: current + delayMs, fn, id });
      return id;
    },
  };
}

async function macrotask(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

// Lets the room's queued work run: promise chains, and the server double's own turns.
async function settleRoom(): Promise<void> {
  await macrotask();
  await macrotask();
  await macrotask();
}

interface PushLike {
  readonly receive: (
    status: string,
    onReply: (reply: unknown) => void,
  ) => PushLike;
}

interface ChannelLike {
  readonly join: (timeoutMs?: number) => PushLike;
  readonly leave: () => void;
  readonly push: (
    event: string,
    payload: unknown,
    onReply?: unknown,
  ) => PushLike;
}

interface SocketLike {
  channel: (topic: string, params: unknown) => ChannelLike;
  readonly connect: () => void;
  readonly disconnect: (onDisconnected?: () => void) => void;
}

// Starts a channel's join. The join is the channel's own, called through the channel so it keeps its receiver.
function startJoin(channel: ChannelLike): PushLike {
  const join = channel.join.bind(channel);
  return join();
}

// A reply that answers with an error, as the server does for a refused join.
function failingPush(): PushLike {
  const push: PushLike = {
    receive: (status, onReply) => {
      if (status === "error") {
        queueMicrotask(() => {
          onReply({ reason: "fixture: the join fails" });
        });
      }
      return push;
    },
  };
  return push;
}

async function deliverAfter(
  until: Promise<void>,
  deliver: () => void,
): Promise<void> {
  await until;
  deliver();
}

/** How long phoenix waits for a channel join before it counts the join as timed out. */
const CONTROL_JOIN_TIMEOUT_MS = 10_000;
/** The timeout the client gives a subscription document's push. */
const DOC_PUSH_TIMEOUT_MS = 120_000;
/** Subscriptions opened by the late-join test: the first, whose reply is held, and the retry's. */
const FIRST_AND_RETRY_SUBSCRIPTIONS = 2;

// A reply the server has answered, delivered once `until` resolves. A join that has not been answered when `timeoutMs`
// has passed on the clock times out, as phoenix's join does; its late answer then reaches only the channel's receivers.
function heldPush(
  push: PushLike,
  until: Promise<void>,
  clock: ManualClock,
  timeoutMs: number,
): PushLike {
  const receivers = new Map<string, (reply: unknown) => void>();
  let answered = false;
  push.receive("ok", (reply) => {
    void deliverAfter(until, () => {
      answered = true;
      receivers.get("ok")?.(reply);
    });
  });
  clock.setTimer(() => {
    if (!answered) {
      receivers.get("timeout")?.({});
    }
  }, timeoutMs);
  const held: PushLike = {
    receive: (status, onReply) => {
      receivers.set(status, onReply);
      return held;
    },
  };
  return held;
}

interface CatchUps {
  fail: boolean;
  hold: Promise<void> | null;
}

interface RoomOptions {
  /** Holds the reply to the first subscription document until this resolves. */
  readonly docHold?: Promise<void>;
  readonly policy: (attempt: number) => JoinOutcome;
  readonly resumed?: boolean;
  readonly seededCount: number;
}

interface LiveRoom {
  readonly bannerShown: () => boolean;
  readonly cancels: { count: number };
  readonly catchUps: CatchUps;
  readonly clock: ManualClock;
  readonly docs: { count: number };
  readonly elements: RoomElements;
  readonly history: ReturnType<typeof createHistory>;
  readonly joinTimes: number[];
  readonly mount: () => void;
  readonly policy: { current: (attempt: number) => JoinOutcome };
  readonly post: (body: string) => void;
  readonly readyState: () => string | undefined;
  readonly reconnect: () => void;
  readonly rowTexts: () => string[];
  readonly store: ReturnType<typeof createRealStore>;
}

interface RoomElements {
  readonly empty: HTMLElement;
  readonly history: HTMLElement;
  readonly input: HTMLElement;
  readonly list: HTMLElement;
  readonly liveRegion: HTMLElement;
  readonly loadOlder: HTMLElement;
  readonly newMessages: HTMLElement;
  readonly offlineBanner: HTMLElement;
  readonly room: HTMLElement;
  readonly scrollAnchor: HTMLElement;
  readonly send: HTMLElement;
}

function roleElement(role: string): HTMLElement {
  return must(
    document.querySelector<HTMLElement>(`[data-role="${role}"]`),
    role,
  );
}

function mountRoomElements(): RoomElements {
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

// A room over the server double. `seededCount` messages are committed before it opens. When `resumed` is set, the
// first of them is the last read message, so the room opens on a window that stops short of the newest message.
function liveRoom(options: RoomOptions): LiveRoom {
  const elements = mountRoomElements();
  const server = createGraphqlServer({ now: () => Date.now() });
  const seeded = Array.from({ length: options.seededCount }, (_unused, index) =>
    server.post({ body: `seed ${index}`, sender: ayah }),
  );
  const clock = manualClock();
  const joinTimes: number[] = [];
  const cancels = { count: 0 };
  const docs = { count: 0 };
  const catchUps: CatchUps = { fail: false, hold: null };
  const policy = { current: options.policy };
  const { connectSocket, request: serverRequest } = server.clientFor(visitor);
  const sockets: SocketLike[] = [];

  // A join on the control channel is the live join: each one is numbered, and answered as the policy says.
  const joinOn = (
    topic: string,
    channel: ChannelLike,
    timeoutMs: number = CONTROL_JOIN_TIMEOUT_MS,
  ): PushLike => {
    if (topic !== CONTROL_TOPIC) {
      return startJoin(channel);
    }
    joinTimes.push(clock.now());
    const outcome = policy.current(joinTimes.length);
    if (outcome.kind === "fail") {
      return failingPush();
    }
    const push = startJoin(channel);
    return outcome.kind === "hold"
      ? heldPush(push, outcome.until, clock, timeoutMs)
      : push;
  };

  const connector = async (): Promise<unknown> => {
    const socket = asDouble<SocketLike>(await connectSocket(""));
    sockets.push(socket);
    const channelOf = socket.channel.bind(socket);
    socket.channel = (topic: string, params: unknown): ChannelLike => {
      const channel = channelOf(topic, params);
      return {
        ...channel,
        join: (timeoutMs?: number) => joinOn(topic, channel, timeoutMs),
        push: (event, payload, timeoutMs) => {
          if (event === "unsubscribe") {
            cancels.count += 1;
          }
          if (event === "doc") {
            docs.count += 1;
            if (docs.count === FIRST_ATTEMPT && options.docHold !== undefined) {
              return heldPush(
                channel.push(event, payload, timeoutMs),
                options.docHold,
                clock,
                DOC_PUSH_TIMEOUT_MS,
              );
            }
          }
          return channel.push(event, payload, timeoutMs);
        },
      };
    };
    return socket;
  };

  const request = async (
    document: string,
    variables: Readonly<Record<string, unknown>>,
  ): Promise<unknown> => {
    // A query that names a message to start after is a catch-up or a page further on; the first load names none.
    const isPageAfter = typeof variables["afterId"] === "string";
    if (isPageAfter && catchUps.hold !== null) {
      await catchUps.hold;
    }
    if (isPageAfter && catchUps.fail) {
      throw new Error("fixture: the catch-up fails");
    }
    return serverRequest(document, variables);
  };

  const store = createRealStore({
    currentUserId: visitor.id,
    elements:
      asDouble<Parameters<typeof createRealStore>[0]["elements"]>(elements),
    roomSlug: ROOM,
  });
  const history = createHistory({
    fetchPage: async (cursor) => {
      const result = await request(familyChatMessagesQuery(), {
        roomSlug: ROOM,
        ...cursor,
      });
      return asDouble<never>(
        messagesPageOf(asDouble<Record<string, unknown>>(result)["data"]) ?? {
          hasNewer: false,
          hasOlder: false,
          nodes: [],
        },
      );
    },
    readMarker: {
      forget: (): void => {
        // Nothing is forgotten in these cases.
      },
      lastReadId: () =>
        options.resumed === true ? (seeded[0]?.id ?? null) : null,
      remember: (): void => {
        // Nothing is remembered in these cases.
      },
    },
    store: asDouble<Parameters<typeof createHistory>[0]["store"]>(store),
  });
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
    request,
    roomSlug: ROOM,
    store,
    userId: visitor.id,
  };
  const client = createSubscriptionClient({
    connectSocket: asDouble<never>(connector),
  });
  const mountRoom = async (): Promise<void> => {
    await mountBrowser(asDouble<never>(room), asDouble<never>(elements), {
      subscriptionClient: asDouble<never>(client),
    });
  };

  return {
    bannerShown: () => elements.offlineBanner.hidden !== true,
    cancels,
    catchUps,
    clock,
    docs,
    elements,
    history,
    joinTimes,
    mount: () => {
      void mountRoom();
    },
    policy,
    post: (body: string) => {
      server.post({ body, sender: ayah });
    },
    readyState: () => elements.room.dataset["connectionState"],
    reconnect: () => {
      // Closes the room's socket and connects it again: the room catches up on the reconnected socket.
      const socket = sockets.at(-1);
      if (socket === undefined) {
        throw new Error("the room has no socket");
      }
      socket.disconnect();
      socket.connect();
    },
    rowTexts: () =>
      [...elements.list.querySelectorAll<HTMLElement>("[data-message-id]")].map(
        (row) => row.textContent,
      ),
    store,
  };
}

// Advances the room's manual clock, step by step, until `check` holds. Each step lets the room react before the next.
async function waitUntil(
  room: Readonly<Pick<LiveRoom, "clock">>,
  check: () => boolean,
  label: string,
  elapsed = 0,
): Promise<void> {
  if (check()) {
    return;
  }
  if (elapsed >= WAIT_LIMIT_MS) {
    throw new Error(`timed out waiting for ${label}`);
  }
  room.clock.advance(STEP_MS);
  await settleRoom();
  return waitUntil(room, check, label, elapsed + STEP_MS);
}

function rowIncludes(
  room: Readonly<Pick<LiveRoom, "rowTexts">>,
  text: string,
): boolean {
  return room.rowTexts().some((row) => row.includes(text));
}

function indexOfRow(
  room: Readonly<Pick<LiveRoom, "rowTexts">>,
  text: string,
): number {
  return room.rowTexts().findIndex((row) => row.includes(text));
}

// The first live join answers only when `until` resolves; later joins answer at once.
function holdFirstJoin(until: Promise<void>): (attempt: number) => JoinOutcome {
  return (attempt) =>
    attempt === FIRST_ATTEMPT ? { kind: "hold", until } : OK;
}

// A latch the test releases.
function gate(): { promise: Promise<void>; release: () => void } {
  const latch: { release: (() => void) | null } = { release: null };
  const promise = new Promise<void>((resolve) => {
    latch.release = resolve;
  });
  return {
    promise,
    release: () => {
      latch.release?.();
    },
  };
}

// A join that never settles.
async function neverSettles(): Promise<void> {
  await new Promise<void>(() => {
    // Nothing resolves it: the room must give up on it by its own timeout.
  });
}

describe("the live-join scenarios, through the production client and the server's socket", () => {
  it("fetches a missed message after its catch-up fails, once the connection is re-established", async () => {
    // @scenario specs/apps/bnest/web-fe/behaviours/family_chat.feature: A missed message is still fetched after its catch-up fails
    const release = gate();
    const room = liveRoom({
      policy: holdFirstJoin(release.promise),
      seededCount: 1,
    });
    room.catchUps.fail = true;
    room.mount();
    await waitUntil(
      room,
      () => room.joinTimes.length >= FIRST_ATTEMPT,
      "the live join to start",
    );
    room.post("joining");
    release.release();

    await waitUntil(
      room,
      () => room.bannerShown(),
      "the offline banner after the catch-up fails",
    );
    room.post("live");
    await waitUntil(
      room,
      () => rowIncludes(room, "live"),
      "the live message to arrive",
    );
    expect(room.bannerShown()).toBe(true);

    room.catchUps.fail = false;
    room.reconnect();
    await waitUntil(
      room,
      () => rowIncludes(room, "joining") && !room.bannerShown(),
      "the missed message to be fetched and the banner to clear",
    );
    expect(rowIncludes(room, "live")).toBe(true);
  });

  it("fills the gap when the window reaches its newest message during the join", async () => {
    // @scenario specs/apps/bnest/web-fe/behaviours/family_chat.feature: Reaching the newest message during the join still fills the gap
    const release = gate();
    const room = liveRoom({
      policy: holdFirstJoin(release.promise),
      resumed: true,
      seededCount: MESSAGE_PAGE_SIZE + UNREAD_EXTRA,
    });
    room.mount();
    await waitUntil(
      room,
      () =>
        room.joinTimes.length >= FIRST_ATTEMPT && room.rowTexts().length > 0,
      "the resumed window to open",
    );
    await room.history.reportScrolledToBottom();
    room.post("joining");
    release.release();

    await waitUntil(
      room,
      () => rowIncludes(room, "joining"),
      "the message committed during the join",
    );
  });

  it("shows a message that arrives early in its server order", async () => {
    // @scenario specs/apps/bnest/web-fe/behaviours/family_chat.feature: A message that arrives early is shown in its server order
    const release = gate();
    const catchUp = gate();
    const room = liveRoom({
      policy: holdFirstJoin(release.promise),
      seededCount: 1,
    });
    room.catchUps.hold = catchUp.promise;
    room.mount();
    await waitUntil(
      room,
      () => room.joinTimes.length >= FIRST_ATTEMPT,
      "the live join to start",
    );
    room.post("joining");
    release.release();
    await waitUntil(
      room,
      () => room.readyState() === "ready",
      "the room to be ready",
    );

    room.post("live");
    await waitUntil(
      room,
      () => rowIncludes(room, "live"),
      "the live message to arrive",
    );
    catchUp.release();
    await waitUntil(
      room,
      () => rowIncludes(room, "joining"),
      "the earlier message to be fetched",
    );

    expect(indexOfRow(room, "joining")).toBeLessThan(indexOfRow(room, "live"));
  });

  it("makes the room usable when the join never settles, and joins again", async () => {
    // @scenario specs/apps/bnest/web-fe/behaviours/family_chat.feature: A join that never settles leaves the room usable and joins again
    const room = liveRoom({
      policy: (attempt) =>
        attempt === FIRST_ATTEMPT
          ? { kind: "hold", until: neverSettles() }
          : OK,
      seededCount: 1,
    });
    room.mount();
    await waitUntil(
      room,
      () => room.readyState() === "ready",
      "the room to be ready after the join timeout",
    );

    expect(room.bannerShown()).toBe(true);
    expect(room.elements.input.hasAttribute("disabled")).toBe(false);
    await waitUntil(
      room,
      () => room.joinTimes.length > FIRST_ATTEMPT && !room.bannerShown(),
      "the second join to succeed and the banner to clear",
    );
  });

  it("retries a failed join with growing delays until it succeeds", async () => {
    // @scenario specs/apps/bnest/web-fe/behaviours/family_chat.feature: A failed join is retried with growing delays until it succeeds
    const room = liveRoom({
      policy: (attempt) =>
        attempt <= RETRIES_BEFORE_SUCCESS ? { kind: "fail" } : OK,
      seededCount: 1,
    });
    room.mount();
    await waitUntil(
      room,
      () => room.joinTimes.length >= ATTEMPTS_NEEDED,
      "three live joins",
    );

    const [first, second, third] = room.joinTimes;
    const firstDelay = (second ?? 0) - (first ?? 0);
    const secondDelay = (third ?? 0) - (second ?? 0);
    expect(firstDelay).toBeLessThanOrEqual(FIRST_RETRY_MAX_MS + STEP_MS);
    expect(secondDelay).toBeGreaterThanOrEqual(SECOND_RETRY_MIN_MS - STEP_MS);
    expect(secondDelay).toBeGreaterThan(firstDelay);
  });

  it("clears the offline banner once the room has caught up after a failed join", async () => {
    // @scenario specs/apps/bnest/web-fe/behaviours/family_chat.feature: The offline banner clears once the room has caught up
    const room = liveRoom({
      policy: (attempt) => (attempt === FIRST_ATTEMPT ? { kind: "fail" } : OK),
      seededCount: 1,
    });
    room.mount();
    await waitUntil(
      room,
      () => room.bannerShown(),
      "the offline banner after the failed join",
    );
    room.post("down");

    await waitUntil(
      room,
      () => rowIncludes(room, "down") && !room.bannerShown(),
      "the message committed while down to be fetched and the banner to clear",
    );
  });

  it("cancels a late join after its timeout, so one live subscription stays open", async () => {
    // @scenario specs/apps/bnest/web-fe/behaviours/family_chat.feature: A late join after a timeout leaves no second live subscription open
    const late = gate();
    const room = liveRoom({
      docHold: late.promise,
      policy: () => OK,
      seededCount: 1,
    });
    room.mount();
    await waitUntil(
      room,
      () => room.readyState() === "ready",
      "the room to be ready after the join timeout",
    );
    await waitUntil(
      room,
      () =>
        room.docs.count >= FIRST_AND_RETRY_SUBSCRIPTIONS && !room.bannerShown(),
      "the retry to subscribe",
    );
    expect(room.cancels.count).toBe(0);

    // The held reply to the first subscription finally answers: the room cancels that subscription.
    late.release();
    await waitUntil(
      room,
      () => room.cancels.count >= 1,
      "the stale subscription to be cancelled",
    );
    expect(room.docs.count - room.cancels.count).toBe(1);
  });

  it("delivers a live message once a refused live join has recovered", async () => {
    // @scenario specs/apps/bnest/web-fe/behaviours/family_chat.feature: A live message still arrives once a failed or timed-out live join has recovered
    const room = liveRoom({
      policy: (attempt) => (attempt === FIRST_ATTEMPT ? { kind: "fail" } : OK),
      seededCount: 1,
    });
    room.mount();
    await waitUntil(
      room,
      () => room.joinTimes.length > FIRST_ATTEMPT && !room.bannerShown(),
      "the live join to recover",
    );

    room.post("live");
    await waitUntil(
      room,
      () => rowIncludes(room, "live"),
      "the live message to arrive",
    );
  });

  it("delivers a live message once a live join that timed out has recovered", async () => {
    // @scenario specs/apps/bnest/web-fe/behaviours/family_chat.feature: A live message still arrives once a failed or timed-out live join has recovered
    const room = liveRoom({
      policy: (attempt) =>
        attempt === FIRST_ATTEMPT
          ? { kind: "hold", until: neverSettles() }
          : OK,
      seededCount: 1,
    });
    room.mount();
    await waitUntil(
      room,
      () => room.joinTimes.length > FIRST_ATTEMPT && !room.bannerShown(),
      "the live join to recover after its timeout",
    );

    room.post("live");
    await waitUntil(
      room,
      () => rowIncludes(room, "live"),
      "the live message to arrive",
    );
  });
});
