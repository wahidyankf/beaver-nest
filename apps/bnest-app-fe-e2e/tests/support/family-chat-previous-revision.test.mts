import assert from "node:assert/strict";
import test from "node:test";
import {
  armedPage,
  CONTROL_TOPIC,
  documentOf,
  fakePage,
  fakeSocket,
  frame,
  ROOM,
  wire,
} from "./family-chat-wire-harness.mts";
import type { FakeLive, FakeRoute } from "./family-chat-wire-harness.mts";

// The earlier-revision wire, driven without a browser (see the harness). It covers the late refusals the rollback-floor
// Thens must wait for, and the subscription pushes that carry errors.

await test("judging a page whose wire was not installed before it loaded fails loudly", () => {
  // Playwright routes a socket through the patch it injects into each new document, so a route added to an already
  // loaded page never sees that page's reconnects: the held page would run unjudged and the Thens would time out.
  const { page, routes } = fakePage();
  assert.throws(() => {
    wire.judgeAgainstRolledBackSlot(page);
  }, /install the wire before the page loads/u);
  assert.equal(routes.socket, undefined, "judging installed a late route");
});

await test("a page whose wire was installed before it loaded can then be judged", async () => {
  const { page, routes } = fakePage();
  await wire.routeGraphqlWire(page);
  assert.ok(routes.socket, "the socket route was not registered");
  wire.judgeAgainstRolledBackSlot(page);
  const ws = fakeSocket();
  await routes.socket(ws.socket);
  ws.fromPage(
    frame("1", "5", CONTROL_TOPIC, "doc", {
      query:
        "subscription FamilyChatMessageCommitted($roomSlug: String!) { familyChatMessageCommitted(roomSlug: $roomSlug) { id } }",
      variables: { roomSlug: ROOM },
    }),
  );
  ws.fromServer(
    frame("1", "5", CONTROL_TOPIC, "phx_reply", { response: {}, status: "ok" }),
  );
  assert.equal(
    wire.previousRevisionTraffic.answered.has("FamilyChatMessageCommitted"),
    true,
  );
});

// How often the bounded poll checks, how late the refused reply lands, and how long the step waits for it.
const POLL_INTERVAL_MS = 25;
const LATE_REPLY_DELAY_MS = 50;
const ANSWER_TIMEOUT_MS = 15_000;
// A Phoenix v2 frame's payload is its fifth element.
const FRAME_PAYLOAD = 4;
const HTTP_OK = 200;

/**
 * The step's bounded poll, as a loop: resolves once the condition holds, and rejects with the message when it does not
 * within the timeout. It checks on a timer, so no await sits inside a loop.
 *
 * @param {() => boolean} condition - What must come to hold.
 * @param {number} timeoutMs - How long to wait for it.
 * @param {string} message - The rejection's message when it does not hold in time.
 * @returns {Promise<void>} Resolves once the condition holds.
 */
async function settle(
  condition: () => boolean,
  timeoutMs: number,
  message: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const check = (): void => {
      if (condition()) {
        resolve();
      } else if (Date.now() >= deadline) {
        reject(new Error(message));
      } else {
        setTimeout(check, POLL_INTERVAL_MS);
      }
    };
    check();
  });
}

await test("a subscription push that carries errors is recorded as a live refusal", async () => {
  const { ws } = await armedPage();
  ws.fromServer(
    frame(null, null, "subscription-1", "subscription:data", {
      result: { data: { familyChatMessageCommitted: { id: "1" } } },
      subscriptionId: "subscription-1",
    }),
  );
  assert.deepEqual(wire.liveRefusals(), []);
  ws.fromServer(
    frame(null, null, "subscription-1", "subscription:data", {
      result: { errors: [{ message: "boom" }] },
      subscriptionId: "subscription-1",
    }),
  );
  assert.deepEqual(wire.liveRefusals(), [
    'subscription: subscription:data errors [{"message":"boom"}]',
  ]);
});

await test("a refused subscription reply that lands after ready is recorded, and the bounded wait on its record sees it", async () => {
  const { ws } = await armedPage();
  // The page's own text is replaced by the frozen one, so the replayed subscription is judged as the bundle sends it.
  ws.fromPage(
    frame("1", "5", CONTROL_TOPIC, "doc", {
      query:
        "subscription FamilyChatMessageCommitted($roomSlug: String!) { familyChatMessageCommitted(roomSlug: $roomSlug) { id } }",
      variables: { roomSlug: ROOM },
    }),
  );
  const [sentToServer] = ws.sent.toServer;
  assert.ok(sentToServer !== undefined, "the subscription was not sent");
  const sentFrame: unknown = JSON.parse(String(sentToServer));
  assert.ok(
    Array.isArray(sentFrame),
    "the subscription was not sent as a frame",
  );
  const sentPayload: unknown = sentFrame[FRAME_PAYLOAD];
  assert.ok(
    typeof sentPayload === "object" &&
      sentPayload !== null &&
      "query" in sentPayload,
    "the subscription frame carries no query",
  );
  assert.equal(sentPayload.query, documentOf("FamilyChatMessageCommitted"));

  // The ready point: the step's single read happens here, before the late reply arrives.
  assert.deepEqual(wire.liveRefusals(), []);

  const lateReply = frame("1", "5", CONTROL_TOPIC, "phx_reply", {
    response: { errors: [{ message: "boom" }] },
    status: "error",
  });
  setTimeout(() => {
    ws.fromServer(lateReply);
  }, LATE_REPLY_DELAY_MS);

  await settle(
    () =>
      wire.previousRevisionTraffic.answered.has("FamilyChatMessageCommitted"),
    ANSWER_TIMEOUT_MS,
    "the live server never answered the replayed FamilyChatMessageCommitted subscription",
  );
  assert.deepEqual(wire.liveRefusals(), [
    `FamilyChatMessageCommitted: socket reply error ${JSON.stringify({ errors: [{ message: "boom" }] })}`,
  ]);
});

await test("a live HTTP answer to a watched operation is recorded, and a clean answer is not a refusal", async () => {
  const { routes } = await armedPage();
  const answer: FakeLive = {
    ok: () => true,
    status: () => HTTP_OK,
    text: async () =>
      JSON.stringify({ data: { familyChatMessages: { nodes: [] } } }),
  };
  const delivered: FakeLive[] = [];
  const route: FakeRoute = {
    abort: () => "aborted",
    continue: () => "continued",
    fetch: async () => answer,
    fulfill: (options) => {
      if ("response" in options) {
        delivered.push(options.response);
      }
      return "fulfilled";
    },
    request: () => ({
      postData: () =>
        JSON.stringify({
          query: documentOf("FamilyChatMessages"),
          variables: { roomSlug: ROOM },
        }),
    }),
  };
  assert.ok(routes.http, "the GraphQL route was not registered");
  await routes.http(route);
  assert.equal(
    wire.previousRevisionTraffic.answered.has("FamilyChatMessages"),
    true,
  );
  assert.equal(
    wire.previousRevisionTraffic.answered.has("FamilyChatMessageCommitted"),
    false,
  );
  assert.deepEqual(wire.liveRefusals(), []);
  assert.deepEqual(delivered, [answer]);
});
