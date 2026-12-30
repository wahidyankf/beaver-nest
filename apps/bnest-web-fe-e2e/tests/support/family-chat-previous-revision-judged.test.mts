import assert from "node:assert/strict";
import test from "node:test";
import {
  CONTROL_TOPIC,
  documentOf,
  fakePage,
  fakeSocket,
  frame,
  ROOM,
  wire,
} from "./family-chat-wire-harness.mts";
import type {
  FakeLive,
  FakeRoute,
  FakeSocket,
} from "./family-chat-wire-harness.mts";

// What the held page's judged documents are counted as, and what the rollback keeps of the traffic before it. The
// rollback scenario arms judging before the page loads its history, so the Then can prove the history query and the
// subscription were judged, and the rollback itself forgets only the answers, never a refusal.

const SUBSCRIPTION =
  "subscription FamilyChatMessageCommitted($roomSlug: String!) { familyChatMessageCommitted(roomSlug: $roomSlug) { id } }";

const HTTP_OK = 200;
// The subscription is pushed twice in the counting scenario.
const TWICE = 2;

const cleanAnswer: FakeLive = {
  ok: () => true,
  status: () => HTTP_OK,
  text: async () => JSON.stringify({ data: {} }),
};

/** A judged fake page: its HTTP handler, the page, and the socket the wire took over. */
interface JudgedPage {
  readonly http: (route: FakeRoute) => unknown;
  readonly page: object;
  readonly ws: FakeSocket;
}

/**
 * A page whose wire is installed and judging armed, with its socket connected and its HTTP route captured.
 *
 * @returns {Promise<JudgedPage>} The page's HTTP handler, the page, and its socket.
 */
async function judgedPage(): Promise<JudgedPage> {
  const { page, routes } = fakePage();
  await wire.routeGraphqlWire(page);
  wire.judgeAgainstRolledBackSlot(page);
  const ws = fakeSocket();
  assert.ok(routes.socket, "the socket route was not registered");
  await routes.socket(ws.socket);
  assert.ok(routes.http, "the GraphQL route was not registered");
  return { http: routes.http, page, ws };
}

/**
 * The route the page's HTTP request reaches: it carries the document, and the live server answers cleanly.
 *
 * @param {string} query - The document the request carries.
 * @returns {FakeRoute} The route the wire handles.
 */
function httpRequest(query: string): FakeRoute {
  return {
    abort: () => "aborted",
    continue: () => "continued",
    fetch: async () => cleanAnswer,
    fulfill: () => "fulfilled",
    request: () => ({
      postData: () => JSON.stringify({ query, variables: { roomSlug: ROOM } }),
    }),
  };
}

await test("each document judged is counted by its operation, over HTTP and the socket", async () => {
  const { http, ws } = await judgedPage();
  assert.deepEqual([...wire.previousRevisionTraffic.judged], []);
  await http(httpRequest(documentOf("FamilyChatMessages")));
  ws.fromPage(
    frame("1", "5", CONTROL_TOPIC, "doc", {
      query: SUBSCRIPTION,
      variables: { roomSlug: ROOM },
    }),
  );
  ws.fromPage(
    frame("1", "6", CONTROL_TOPIC, "doc", {
      query: SUBSCRIPTION,
      variables: { roomSlug: ROOM },
    }),
  );
  assert.equal(
    wire.previousRevisionTraffic.judged.get("FamilyChatMessages"),
    1,
  );
  assert.equal(
    wire.previousRevisionTraffic.judged.get("FamilyChatMessageCommitted"),
    TWICE,
  );
});

await test("a page that is not judging counts no judged document", async () => {
  const { page, routes } = fakePage();
  await wire.routeGraphqlWire(page);
  assert.ok(routes.http, "the GraphQL route was not registered");
  const before = new Map(wire.previousRevisionTraffic.judged);
  await routes.http(httpRequest(documentOf("FamilyChatMessages")));
  assert.deepEqual([...wire.previousRevisionTraffic.judged], [...before]);
});

await test("arming the judge again starts the judged count over", async () => {
  const { http, page } = await judgedPage();
  await http(httpRequest(documentOf("FamilyChatMessages")));
  assert.equal(
    wire.previousRevisionTraffic.judged.get("FamilyChatMessages"),
    1,
  );
  wire.judgeAgainstRolledBackSlot(page);
  assert.deepEqual([...wire.previousRevisionTraffic.judged], []);
});

/**
 * The traffic before a rollback: the history and the subscription judged and answered, one refused document, one live
 * error.
 *
 * @returns {Promise<FakeSocket>} The socket of the page that carried the traffic.
 */
async function trafficBeforeRollback(): Promise<FakeSocket> {
  const page = await judgedPage();
  await page.http(httpRequest(documentOf("FamilyChatMessages")));
  page.ws.fromPage(
    frame("1", "5", CONTROL_TOPIC, "doc", {
      query: SUBSCRIPTION,
      variables: { roomSlug: ROOM },
    }),
  );
  page.ws.fromServer(
    frame("1", "5", CONTROL_TOPIC, "phx_reply", { response: {}, status: "ok" }),
  );
  page.ws.fromPage(
    frame("1", "7", CONTROL_TOPIC, "doc", {
      query: "query Unknown { notInTheFrozenSchema }",
      variables: {},
    }),
  );
  page.ws.fromServer(
    frame(null, null, "subscription-1", "subscription:data", {
      result: { errors: [{ message: "boom" }] },
      subscriptionId: "subscription-1",
    }),
  );
  return page.ws;
}

await test("the rollback forgets the answers so far and keeps every refusal and judged count", async () => {
  await trafficBeforeRollback();
  assert.equal(
    wire.previousRevisionTraffic.answered.has("FamilyChatMessageCommitted"),
    true,
  );
  assert.equal(wire.refusals().length, 1);
  assert.equal(wire.liveRefusals().length, 1);

  wire.forgetAnsweredBeforeRollback();

  assert.equal(wire.previousRevisionTraffic.answered.size, 0);
  assert.equal(wire.refusals().length, 1);
  assert.equal(wire.liveRefusals().length, 1);
  assert.equal(
    wire.previousRevisionTraffic.judged.get("FamilyChatMessages"),
    1,
  );
});

await test("after the rollback, only the re-subscribed subscription's answer satisfies the wait", async () => {
  const ws = await trafficBeforeRollback();
  wire.forgetAnsweredBeforeRollback();
  assert.equal(
    wire.previousRevisionTraffic.answered.has("FamilyChatMessageCommitted"),
    false,
  );
  ws.fromPage(
    frame("1", "8", CONTROL_TOPIC, "doc", {
      query: SUBSCRIPTION,
      variables: { roomSlug: ROOM },
    }),
  );
  ws.fromServer(
    frame("1", "8", CONTROL_TOPIC, "phx_reply", { response: {}, status: "ok" }),
  );
  assert.equal(
    wire.previousRevisionTraffic.answered.has("FamilyChatMessageCommitted"),
    true,
  );
});

await test("a document the rolled-back schema refuses is answered with its GraphQL errors, never sent live", async () => {
  const { http } = await judgedPage();
  const bodies: string[] = [];
  let asked = 0;
  const route: FakeRoute = {
    ...httpRequest("query FamilyChatMessages { notInTheFrozenSchema }"),
    fetch: async () => {
      asked += 1;
      return cleanAnswer;
    },
    fulfill: (options) => {
      if ("body" in options) {
        bodies.push(options.body);
      }
      return "fulfilled";
    },
  };

  await http(route);

  assert.equal(asked, 0, "the live server was asked a refused document");
  assert.equal(bodies.length, 1);
  assert.match(bodies[0] ?? "", /"errors"/u);
  assert.match(bodies[0] ?? "", /notInTheFrozenSchema/u);
});

await test("a refused document whose retry is accepted leaves no refusal unretried", async () => {
  const { http } = await judgedPage();
  await http({
    ...httpRequest("query FamilyChatMessages { notInTheFrozenSchema }"),
    fulfill: () => "fulfilled",
  });
  assert.equal(wire.unretriedRefusals().length, 1);

  await http(httpRequest(documentOf("FamilyChatMessages")));

  assert.deepEqual(wire.unretriedRefusals(), []);
});

/**
 * A live answer that has not come back yet, and the function that delivers it.
 * @returns {{answer: Promise<FakeLive>, settle: (live: FakeLive) => void}} The answer and its settler.
 */
function laterAnswer(): {
  answer: Promise<FakeLive>;
  settle: (live: FakeLive) => void;
} {
  const resolver: { settle?: (live: FakeLive) => void } = {};
  const answer = new Promise<FakeLive>((resolve) => {
    resolver.settle = resolve;
  });
  return {
    answer,
    settle: (live: FakeLive) => {
      assert.ok(resolver.settle, "the answer was not awaited");
      resolver.settle(live);
    },
  };
}

await test("an accepted answer sent before a refusal does not settle that refusal", async () => {
  const { http } = await judgedPage();
  await http(httpRequest(documentOf("FamilyChatMessages")));
  await http({
    ...httpRequest("query FamilyChatMessages { notInTheFrozenSchema }"),
    fulfill: () => "fulfilled",
  });

  assert.equal(wire.unretriedRefusals().length, 1);
});

await test("an accepted answer still in flight when a refusal is sent does not settle that refusal", async () => {
  const { http } = await judgedPage();
  const late = laterAnswer();
  const pending = http({
    ...httpRequest(documentOf("FamilyChatMessages")),
    fetch: async () => late.answer,
  });
  await http({
    ...httpRequest("query FamilyChatMessages { notInTheFrozenSchema }"),
    fulfill: () => "fulfilled",
  });

  late.settle(cleanAnswer);
  await pending;

  assert.equal(wire.unretriedRefusals().length, 1);
});

await test("two refusals need two accepted retries; one retry settles one of them", async () => {
  const { http } = await judgedPage();
  const refused = {
    ...httpRequest("query FamilyChatMessages { notInTheFrozenSchema }"),
    fulfill: () => "fulfilled",
  };
  await http(refused);
  await http(refused);
  await http(httpRequest(documentOf("FamilyChatMessages")));

  assert.equal(wire.unretriedRefusals().length, 1);
});

await test("over the socket, a refused push is answered with an error and never sent to the server", async () => {
  const { ws } = await judgedPage();
  ws.fromPage(
    frame("1", "7", CONTROL_TOPIC, "doc", {
      query: "query FamilyChatMessages { notInTheFrozenSchema }",
      variables: { roomSlug: ROOM },
    }),
  );

  assert.deepEqual(
    ws.sent.toServer,
    [],
    "the refused push reached the live server",
  );
  assert.equal(ws.sent.toPage.length, 1);
  const [refusal] = wire.refusals();
  const reason = (refusal ?? "").replace(/^FamilyChatMessages: /u, "");
  assert.equal(
    ws.sent.toPage[0],
    frame("1", "7", CONTROL_TOPIC, "phx_reply", {
      response: { errors: [{ message: reason }] },
      status: "error",
    }),
  );
  assert.match(reason, /notInTheFrozenSchema/u);
  assert.equal(wire.refusals().length, 1);
  assert.equal(wire.unretriedRefusals().length, 1);
});

await test("over the socket, an ok reply to the retry settles the refusal", async () => {
  const { ws } = await judgedPage();
  ws.fromPage(
    frame("1", "7", CONTROL_TOPIC, "doc", {
      query: "query FamilyChatMessages { notInTheFrozenSchema }",
      variables: { roomSlug: ROOM },
    }),
  );
  ws.fromPage(
    frame("1", "8", CONTROL_TOPIC, "doc", {
      query: documentOf("FamilyChatMessages"),
      variables: { roomSlug: ROOM },
    }),
  );
  assert.equal(
    ws.sent.toServer.length,
    1,
    "the retry was not sent to the server",
  );
  assert.equal(wire.unretriedRefusals().length, 1);

  ws.fromServer(
    frame("1", "8", CONTROL_TOPIC, "phx_reply", { response: {}, status: "ok" }),
  );

  assert.deepEqual(wire.unretriedRefusals(), []);
  assert.deepEqual(wire.liveRefusals(), []);
});
