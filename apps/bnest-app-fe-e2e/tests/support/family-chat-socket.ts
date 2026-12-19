import { expect } from "@playwright/test";
import type { Page, WebSocketRoute } from "@playwright/test";

// The room's subscription socket, routed through the test so a scenario can
// really drop it: every connection the page opens is passed straight
// through to the server (`connectToServer`, which forwards every frame both
// ways), until `drop` closes the live one from the server side and refuses
// new ones -- the browser sees a genuine close and its own reconnect
// attempts genuinely fail -- and `restore` lets the next attempt through.
// `page.on("websocket")` (`watchSockets`) observes the same sockets without
// changing them.

const SOCKET_URL = /\/api\/graphql\/socket\/websocket/u;
// A server going away, as a cut-over slot does.
const GOING_AWAY = 1001;

export interface SocketGate {
  /** When each connection the gate let through was opened. */
  openedAt: number[];
  readonly drop: () => Promise<void>;
  readonly restore: () => void;
}

/**
 * Must be installed before the page opens the socket it is to govern.
 *
 * @param {Page} page - The page whose room socket is governed.
 * @returns {Promise<SocketGate>} The gate: when each connection opened, and how to drop and restore the socket.
 */
export async function gateRoomSocket(page: Page): Promise<SocketGate> {
  let refusing = false;
  const live = new Map<WebSocketRoute, WebSocketRoute>();
  const openedAt: number[] = [];
  await page.routeWebSocket(SOCKET_URL, async (socket) => {
    if (refusing) {
      await socket.close({ code: GOING_AWAY, reason: "dropped" });
      return;
    }
    live.set(socket, socket.connectToServer());
    openedAt.push(Date.now());
    socket.onClose(() => live.delete(socket));
  });
  return {
    async drop() {
      refusing = true;
      // Both halves: the browser's end sees the close, and the server's
      // end stops delivering to a socket nobody holds any more.
      await Promise.all(
        [...live].flatMap(([socket, server]) => [
          socket.close({ code: GOING_AWAY, reason: "dropped" }),
          server.close({ code: GOING_AWAY, reason: "dropped" }),
        ]),
      );
      live.clear();
    },
    openedAt,
    restore() {
      refusing = false;
    },
  };
}

export interface SocketLog {
  opened: number[];
  closed: number[];
}

/**
 * Every room socket the page opens from now on, and when each closed.
 *
 * @param {Page} page - The page whose room sockets are watched.
 * @returns {SocketLog} When each room socket opened and closed.
 */
export function watchSockets(page: Page): SocketLog {
  const log: SocketLog = { closed: [], opened: [] };
  page.on("websocket", (socket) => {
    if (!SOCKET_URL.test(socket.url())) {
      return;
    }
    log.opened.push(Date.now());
    socket.on("close", () => log.closed.push(Date.now()));
  });
  return log;
}

export interface JoinLog {
  /** The topic of every `phx_join` frame the page's room sockets send from now on. */
  topics: string[];
}

// A Phoenix v2 frame is [join_ref, ref, topic, event, payload].
const FRAME_TOPIC = 2;
const FRAME_EVENT = 3;

/**
 * The topic of a Phoenix `phx_join` frame (`[join_ref, ref, topic, event, payload]`), or undefined for any other frame.
 *
 * @param {string | Buffer} payload - A frame the socket sent.
 * @returns {string | undefined} The joined topic, or undefined.
 */
function joinTopic(payload: string | Buffer): string | undefined {
  const frame: unknown = JSON.parse(String(payload));
  if (!Array.isArray(frame)) {
    return undefined;
  }
  const topic: unknown = frame[FRAME_TOPIC];
  const event: unknown = frame[FRAME_EVENT];
  return event === "phx_join" && typeof topic === "string" ? topic : undefined;
}

/**
 * Every `phx_join` frame the page's room sockets send from now on, by topic.
 *
 * @param {Page} page - The page whose room sockets are watched.
 * @returns {JoinLog} The topic of each join frame sent.
 */
export function watchJoins(page: Page): JoinLog {
  const log: JoinLog = { topics: [] };
  page.on("websocket", (socket) => {
    if (!SOCKET_URL.test(socket.url())) {
      return;
    }
    socket.on(
      "framesent",
      ({ payload }: Readonly<{ payload: string | Buffer }>) => {
        const topic = joinTopic(payload);
        if (topic !== undefined) {
          log.topics.push(topic);
        }
      },
    );
  });
  return log;
}

export interface SubscriptionLog {
  /** How many times the server has acknowledged the room's subscription. */
  acknowledged: number;
}

/**
 * Every subscription the server acknowledges to this page from now on: the
 * reply to the room's `doc` push, which carries the subscription's ID. Until
 * the first one arrives the room is not yet subscribed, so dropping the
 * socket earlier would test the first connect, not a reconnect.
 *
 * @param {Page} page - The page whose room sockets are watched.
 * @returns {SubscriptionLog} How many subscription acknowledgements arrived.
 */
export function watchSubscriptions(page: Page): SubscriptionLog {
  const log: SubscriptionLog = { acknowledged: 0 };
  page.on("websocket", (socket) => {
    if (!SOCKET_URL.test(socket.url())) {
      return;
    }
    socket.on(
      "framereceived",
      ({ payload }: Readonly<{ payload: string | Buffer }>) => {
        if (String(payload).includes('"subscriptionId"')) {
          log.acknowledged += 1;
        }
      },
    );
  });
  return log;
}

const trackedSubscriptions = new WeakMap<Page, SubscriptionLog>();

/**
 * Follows the room's subscription on this page across reloads, so `waitForRoomSubscribed` can tell whether the
 * current page load has one. Must be installed before the page opens the room.
 *
 * @param {Page} page - The page whose room subscription is followed.
 */
export function trackRoomSubscription(page: Page): void {
  if (trackedSubscriptions.has(page)) {
    return;
  }
  const log = watchSubscriptions(page);
  trackedSubscriptions.set(page, log);
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) {
      log.acknowledged = 0;
    }
  });
}

/**
 * Waits until the server has acknowledged the current page load's room subscription. A message posted before
 * that point is not pushed to the page, so a scenario that posts and then waits for the push must wait here
 * first. Does nothing for a page whose subscription is not tracked.
 *
 * @param {Page} page - The page whose subscription is awaited.
 */
export async function waitForRoomSubscribed(page: Page): Promise<void> {
  const log = trackedSubscriptions.get(page);
  if (log === undefined) {
    return;
  }
  await expect
    .poll(() => log.acknowledged, { timeout: 15_000 })
    .toBeGreaterThan(0);
}

export interface CatchUp {
  answeredAt: number;
  ids: string[];
}

// A property of a parsed JSON value, or undefined when the value is no object or lacks it.
function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && key in value
    ? Reflect.get(value, key)
    : undefined;
}

function isCatchUp(postData: string): boolean {
  if (!postData.includes("FamilyChatMessages")) {
    return false;
  }
  const body: unknown = JSON.parse(postData);
  return typeof field(field(body, "variables"), "afterId") === "string";
}

// The message ids of a catch-up page's answer, in the order the page lists them.
function answeredIds(payload: unknown): string[] {
  const nodes = field(
    field(field(payload, "data"), "familyChatMessages"),
    "nodes",
  );
  if (!Array.isArray(nodes)) {
    return [];
  }
  const ids: string[] = [];
  for (const node of nodes) {
    const id = field(node, "id");
    if (typeof id === "string") {
      ids.push(id);
    }
  }
  return ids;
}

/**
 * Every catch-up page the room receives from now on -- a
 * `familyChatMessages` query after a known message (`afterId`), which only
 * the reconnect sequence sends -- with the message IDs it was answered with.
 *
 * @param {Page} page - The page whose catch-up answers are recorded.
 * @returns {CatchUp[]} Each catch-up answer with when it arrived and its message ids.
 */
export function recordCatchUps(page: Page): CatchUp[] {
  const catchUps: CatchUp[] = [];
  page.on("response", async (response) => {
    if (!isCatchUp(response.request().postData() ?? "")) {
      return;
    }
    const answeredAt = Date.now();
    const payload: unknown = await response.json().catch(() => ({}));
    catchUps.push({ answeredAt, ids: answeredIds(payload) });
  });
  return catchUps;
}

/**
 * Waits for the room to report a connected, subscribed socket again.
 *
 * @param {Page} page - The page showing the room.
 */
export async function expectRoomConnected(page: Page): Promise<void> {
  await expect(page.locator('[data-role="family-chat-room"]')).toHaveAttribute(
    "data-connection-state",
    "ready",
    { timeout: 15_000 },
  );
}
