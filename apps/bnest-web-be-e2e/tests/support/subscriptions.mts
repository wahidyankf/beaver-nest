import type { Page } from "@playwright/test";

// A minimal Absinthe/Phoenix channel subscription client, run *inside* the
// real browser page (via page.evaluate) so the WebSocket handshake carries
// the page's own session cookies automatically -- exactly as a real family
// chat client would connect, and exactly what tech-doc 008 requires (socket
// identity resolves only from the server session, never from client-sent
// params). A Node-side `ws` client would need to forge a Cookie header by
// hand; this avoids that entirely by reusing the browser's real cookie jar.
//
// Wire protocol: Phoenix channels v2 JSON-array serializer
// `[joinRef, ref, topic, event, payload]`, joining the reserved
// `__absinthe__:control` topic, then sending a `doc` event carrying the
// subscription's GraphQL document. Absinthe pushes each event as
// `subscription:data` on the topic equal to the `doc` reply's
// `subscriptionId`.
//
// `runFamilyChatHandshake` executes inside the browser (Playwright
// serializes the function's own source and re-evaluates it in page
// context), so it cannot close over anything outside its own body -- not a
// module-scope const, not a sibling function -- everything it needs (incl.
// `CONTROL_TOPIC`) must be declared inside it. A previous revision hoisted
// `CONTROL_TOPIC` out to shorten a line and broke the handshake with a
// silent in-page `ReferenceError` on every real run; kept as one flat
// listener rather than split across named helpers, which would each need
// the same closured `state`/`resolve`/`reject` passed by hand.

interface FamilyChatSocketState {
  socket: WebSocket;
  events: unknown[];
  subscriptionId: string | null;
  ref: number;
}

declare global {
  var familyChatSocketState: FamilyChatSocketState | undefined;
}

/** The page operations a socket close needs, so a unit test can stand in for a page. */
export interface ClosablePage {
  readonly isClosed: () => boolean;
  readonly evaluate: (pageFunction: () => void) => Promise<unknown>;
}
interface HandshakeArgs {
  readonly query: string;
  readonly variables: Readonly<Record<string, unknown>>;
}

async function runFamilyChatHandshake({
  query: doc,
  variables: docVariables,
}: HandshakeArgs): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const CONTROL_TOPIC = "__absinthe__:control";
    // The positions in a Phoenix v2 frame: [joinRef, ref, topic, event, payload].
    const TOPIC_INDEX = 2;
    const EVENT_INDEX = 3;
    const PAYLOAD_INDEX = 4;
    const socket = new WebSocket(
      `${globalThis.location.origin.replace(/^http/u, "ws")}/api/graphql/socket/websocket?vsn=2.0.0`,
    );
    const state: FamilyChatSocketState = {
      events: [],
      ref: 1,
      socket,
      subscriptionId: null,
    };
    globalThis.familyChatSocketState = state;
    const handshakeTimeoutMs = 10_000;
    const timeout = setTimeout(() => {
      reject(new Error("family chat socket handshake timed out"));
    }, handshakeTimeoutMs);
    const send = (event: string, payload: unknown): void => {
      socket.send(
        JSON.stringify(["1", String(state.ref), CONTROL_TOPIC, event, payload]),
      );
    };
    socket.addEventListener("open", () => {
      send("phx_join", {});
    });
    socket.addEventListener("error", () => {
      clearTimeout(timeout);
      reject(new Error("family chat socket connection failed"));
    });
    socket.addEventListener("message", (event: MessageEvent<string>) => {
      const frame: unknown = JSON.parse(event.data);
      if (!Array.isArray(frame)) {
        return;
      }
      const topic: unknown = frame.at(TOPIC_INDEX);
      const kind: unknown = frame.at(EVENT_INDEX);
      const payload: unknown = frame.at(PAYLOAD_INDEX);
      if (topic !== CONTROL_TOPIC || kind !== "phx_reply") {
        if (kind === "subscription:data") {
          state.events.push(payload);
        }
        return;
      }
      const reply =
        typeof payload === "object" && payload !== null ? payload : {};
      const status: unknown = "status" in reply ? reply.status : undefined;
      const response: unknown =
        "response" in reply ? reply.response : undefined;
      const subscriptionId: unknown =
        typeof response === "object" &&
        response !== null &&
        "subscriptionId" in response
          ? response.subscriptionId
          : undefined;
      if (typeof subscriptionId === "string" && subscriptionId !== "") {
        state.subscriptionId = subscriptionId;
        clearTimeout(timeout);
        resolve();
      } else if (status !== "ok" && state.subscriptionId === null) {
        clearTimeout(timeout);
        reject(new Error(`join/doc rejected: ${JSON.stringify(payload)}`));
      } else {
        state.ref += 1;
        send("doc", { query: doc, variables: docVariables });
      }
    });
  });
}

export async function connectFamilyChatSubscription(
  page: Page,
  query: string,
  variables: Readonly<Record<string, unknown>>,
): Promise<void> {
  await page.evaluate(runFamilyChatHandshake, { query, variables });
}

/**
 * Opens the GraphQL socket from the page, carrying whatever session cookies
 * the page holds, and reports whether the server completed the WebSocket
 * handshake. A refused handshake never opens: the browser reports an error
 * and closes it.
 *
 * @param {Page} page - The page that opens the socket.
 * @returns {Promise<"open" | "rejected">} `open` when the handshake completed, `rejected` when it did not.
 */
export async function openFamilyChatSocket(
  page: Page,
): Promise<"open" | "rejected"> {
  return page.evaluate(
    async () =>
      new Promise<"open" | "rejected">((resolve) => {
        const socket = new WebSocket(
          `${globalThis.location.origin.replace(/^http/u, "ws")}/api/graphql/socket/websocket?vsn=2.0.0`,
        );
        socket.addEventListener("open", () => {
          socket.close();
          resolve("open");
        });
        socket.addEventListener("close", () => {
          resolve("rejected");
        });
      }),
  );
}

export async function familyChatSubscriptionEvents(
  page: Page,
): Promise<unknown[]> {
  return page.evaluate(() => globalThis.familyChatSocketState?.events ?? []);
}

// A closed page has no open socket: closing its browser context already dropped the WebSocket, and evaluate would
// reject. The lifecycle After hook closes contexts before this hook can run, so the check keeps the close idempotent.
export async function closeFamilyChatSubscription(
  page: ClosablePage,
): Promise<void> {
  if (page.isClosed()) {
    return;
  }

  await page.evaluate(() => {
    globalThis.familyChatSocketState?.socket.close();
    globalThis.familyChatSocketState = undefined;
  });
}
