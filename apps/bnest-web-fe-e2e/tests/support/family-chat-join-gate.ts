import type { Page, Route, WebSocketRoute } from "@playwright/test";

// The room's live socket and the catch-up HTTP requests that follow a live join, routed through Playwright so a
// scenario can hold, fail or cancel a join and hold or fail a catch-up. A Phoenix v2 frame is
// [join_ref, ref, topic, event, payload]. Frames the scenario does not touch pass through unchanged.

const SOCKET_URL = /\/api\/graphql\/socket\/websocket/u;
const GRAPHQL_URL = "**/api/graphql";
const CONTROL_TOPIC = "__absinthe__:control";
const FRAME_TOPIC = 2;
const FRAME_EVENT = 3;
const FRAME_REF = 1;
const PAYLOAD_INDEX = 4;
const FAILED_JOIN_REASON = "fixture: the join fails";

interface HeldReply {
  readonly frame: string;
  readonly socket: WebSocketRoute;
}

interface GateState {
  acknowledged: number;
  cancelled: number;
  catchUpsFail: boolean;
  catchUpsHold: boolean;
  failsLeft: number;
  held: HeldReply[];
  heldCatchUps: Route[];
  holdNext: boolean;
  holdNextSubscription: boolean;
  heldSubscriptions: HeldReply[];
  joinRefs: Set<string>;
  docRefs: Set<string>;
  joinSent: number[];
  joined: boolean;
  sockets: WebSocketRoute[];
}

export interface JoinGate {
  /** Holds the next live join's reply until releaseHeldJoins. */
  readonly holdNextJoin: () => void;
  /** Holds the reply to the next subscription document until releaseHeldSubscriptions. */
  readonly holdNextSubscription: () => void;
  /** Answers every held subscription reply now. */
  readonly releaseHeldSubscriptions: () => Promise<void>;
  /** Answers the next count live joins with an error. */
  readonly failNextJoins: (count: number) => void;
  /** Answers every held live join now. */
  readonly releaseHeldJoins: () => Promise<void>;
  /** Makes the catch-ups after a live join wait until releaseCatchUps. */
  readonly holdCatchUps: () => void;
  /** Answers the held catch-ups now, and lets later ones through. */
  readonly releaseCatchUps: () => Promise<void>;
  /** Fails the catch-ups after a live join while on. */
  readonly failCatchUps: (on: boolean) => void;
  /** Closes every live socket of the room, so the room reconnects by itself. */
  readonly dropSockets: () => Promise<void>;
  /** When each live join was sent, in order. */
  readonly joinSentAt: () => number[];
  /** Subscriptions the server has acknowledged. */
  readonly acknowledged: () => number;
  /** Unsubscribe frames the room has sent. */
  readonly cancelled: () => number;
}

function frameField(frame: string, index: number): unknown {
  try {
    const parsed: unknown = JSON.parse(frame);
    return Array.isArray(parsed) ? parsed.at(index) : undefined;
  } catch {
    return undefined;
  }
}

// A subscription document's reply: its response carries the subscription id the document was given. A live message
// and the reply to an unsubscribe carry no such response.
function isSubscriptionReply(frame: string): boolean {
  if (
    frameField(frame, FRAME_EVENT) !== "phx_reply" ||
    frameField(frame, FRAME_TOPIC) !== CONTROL_TOPIC
  ) {
    return false;
  }
  const payload = frameField(frame, PAYLOAD_INDEX);
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("response" in payload)
  ) {
    return false;
  }
  const { response } = payload;
  return (
    typeof response === "object" &&
    response !== null &&
    "subscriptionId" in response &&
    typeof response.subscriptionId === "string"
  );
}

// The reply to a subscription document the room sent: the unsubscribe reply carries a subscription id too, so only the
// reply to a document's own ref counts.
function isDocReply(
  frame: string,
  isDocRef: (ref: string) => boolean,
): boolean {
  return (
    isSubscriptionReply(frame) && isDocRef(String(frameField(frame, FRAME_REF)))
  );
}

// A control-channel join's reply: it answers the ref of a join the room sent on the control channel.
function isControlJoinReply(
  frame: string,
  isJoinRef: (ref: string) => boolean,
): boolean {
  return (
    frameField(frame, FRAME_EVENT) === "phx_reply" &&
    frameField(frame, FRAME_TOPIC) === CONTROL_TOPIC &&
    isJoinRef(String(frameField(frame, FRAME_REF)))
  );
}

function failedJoinReply(frame: string): string {
  const parsed: unknown = JSON.parse(frame);
  if (!Array.isArray(parsed)) {
    throw new TypeError("not a Phoenix frame");
  }
  return JSON.stringify([
    parsed.at(0),
    parsed.at(1),
    parsed.at(FRAME_TOPIC),
    "phx_reply",
    { response: { reason: FAILED_JOIN_REASON }, status: "error" },
  ]);
}

/**
 * Routes the room's sockets and its catch-up requests from now on. Install it after the room has opened, then reload:
 * the reloaded room is the one the gate governs.
 *
 * @param {Page} page - The page showing the room.
 * @returns {Promise<JoinGate>} The gate.
 */
export async function installJoinGate(page: Page): Promise<JoinGate> {
  const state: GateState = {
    acknowledged: 0,
    cancelled: 0,
    catchUpsFail: false,
    catchUpsHold: false,
    docRefs: new Set(),
    failsLeft: 0,
    held: [],
    heldCatchUps: [],
    heldSubscriptions: [],
    holdNext: false,
    holdNextSubscription: false,
    joinRefs: new Set(),
    joinSent: [],
    joined: false,
    sockets: [],
  };
  await page.routeWebSocket(SOCKET_URL, (socket) => {
    const server = socket.connectToServer();
    state.sockets.push(socket);
    // A new connection has joined nothing yet.
    state.joined = false;
    socket.onClose(() => {
      state.sockets = state.sockets.filter((open) => open !== socket);
    });
    socket.onMessage((message) => {
      const frame = String(message);
      if (
        frameField(frame, FRAME_EVENT) === "phx_join" &&
        frameField(frame, FRAME_TOPIC) === CONTROL_TOPIC
      ) {
        state.joinSent.push(Date.now());
        state.joinRefs.add(String(frameField(frame, FRAME_REF)));
      }
      if (
        frameField(frame, FRAME_EVENT) === "doc" &&
        frameField(frame, FRAME_TOPIC) === CONTROL_TOPIC
      ) {
        state.docRefs.add(String(frameField(frame, FRAME_REF)));
      }
      if (frameField(frame, FRAME_EVENT) === "unsubscribe") {
        state.cancelled += 1;
      }
      server.send(frame);
    });
    server.onMessage((message) => {
      const frame = String(message);
      if (isControlJoinReply(frame, (ref) => state.joinRefs.has(ref))) {
        state.joinRefs.delete(String(frameField(frame, FRAME_REF)));
        if (state.failsLeft > 0) {
          state.failsLeft -= 1;
          socket.send(failedJoinReply(frame));
          return;
        }
        if (state.holdNext) {
          state.holdNext = false;
          state.held.push({ frame, socket });
          return;
        }
        state.joined = true;
      }
      if (
        isDocReply(frame, (ref) => state.docRefs.has(ref)) &&
        state.holdNextSubscription
      ) {
        state.holdNextSubscription = false;
        state.docRefs.delete(String(frameField(frame, FRAME_REF)));
        state.heldSubscriptions.push({ frame, socket });
        return;
      }
      // Only a subscription document's reply is an acknowledged subscription.
      if (isDocReply(frame, (ref) => state.docRefs.has(ref))) {
        state.docRefs.delete(String(frameField(frame, FRAME_REF)));
        state.acknowledged += 1;
      }
      socket.send(frame);
    });
  });
  await page.route(GRAPHQL_URL, async (route) => {
    const body = route.request().postData() ?? "";
    // A query after a live join is a catch-up; the initial load comes before the join and passes.
    if (!state.joined || !body.includes("FamilyChatMessages")) {
      await route.continue();
      return;
    }
    if (state.catchUpsFail) {
      await route.abort("connectionfailed");
      return;
    }
    if (state.catchUpsHold) {
      state.heldCatchUps.push(route);
      return;
    }
    await route.continue();
  });
  return {
    acknowledged: () => state.acknowledged,
    cancelled: () => state.cancelled,
    dropSockets: async () => {
      await Promise.all(
        state.sockets.map(async (socket) => {
          await socket.close({ code: 1001, reason: "dropped by the test" });
        }),
      );
    },
    failCatchUps: (on) => {
      state.catchUpsFail = on;
    },
    failNextJoins: (count) => {
      state.failsLeft = count;
    },
    holdCatchUps: () => {
      state.catchUpsHold = true;
    },
    holdNextJoin: () => {
      state.holdNext = true;
    },
    holdNextSubscription: () => {
      state.holdNextSubscription = true;
    },
    joinSentAt: () => [...state.joinSent],
    releaseCatchUps: async () => {
      state.catchUpsHold = false;
      await Promise.all(
        state.heldCatchUps.splice(0).map(async (route) => {
          await route.continue();
        }),
      );
    },
    releaseHeldJoins: async () => {
      for (const { frame, socket } of state.held.splice(0)) {
        state.joined = true;
        socket.send(frame);
      }
    },
    releaseHeldSubscriptions: async () => {
      for (const { frame, socket } of state.heldSubscriptions.splice(0)) {
        state.acknowledged += 1;
        socket.send(frame);
      }
    },
  };
}
