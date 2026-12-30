import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import type { Schema } from "./family-chat-previous-revision-judge.ts";

// The judge is a .ts file in a commonjs package, which node --test would load as CommonJS and fail on. This hook loads
// it as a TypeScript module, so the judge runs here as it runs in the wire.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith("/family-chat-previous-revision-judge.ts")) {
      return nextLoad(url, { ...context, format: "module-typescript" });
    }
    return nextLoad(url, context);
  },
});
const {
  judgeDocument,
  liveProblems,
  previousRevisionFixture,
  replyRefusals,
  subscriptionRefusals,
} = await import("./family-chat-previous-revision-judge.ts");

const HTTP_OK = 200;
const HTTP_SERVER_ERROR = 500;

// The frozen rolled-back schema, and the previous bundle's documents that the wire replays against it.
const FIXTURE = path.resolve(
  import.meta.dirname,
  "../../../../libs/ts-test-support/fixtures/family_chat_previous_revision.json",
);
const fixture = previousRevisionFixture(
  JSON.parse(readFileSync(FIXTURE, "utf8")),
);
const frozen = fixture.rolledBackSlot.schema;

// A schema whose arguments differ in nullability and list wrapping, for the variable-position rule.
const typed: Schema = {
  objects: { Item: { id: "ID" } },
  roots: {
    item: {
      args: {
        ids: "[Int]",
        limit: "Int",
        required: "Int!",
        strictIds: "[Int!]",
      },
      kind: "query",
      type: "Item",
    },
  },
};

const judge = (
  query: string,
  variables: Readonly<Record<string, unknown>> = {},
  schema: Schema = frozen,
): string[] => judgeDocument(query, variables, schema);

await test("the previous bundle's own documents are accepted by the rolled-back schema", () => {
  for (const [name, { document }] of Object.entries(
    fixture.previousClient.documents,
  )) {
    assert.deepEqual(judge(document), [], name);
  }
});

await test("a non-null variable into a nullable argument is accepted", () => {
  assert.deepEqual(
    judge(
      "query Q($n: Int!) { item(required: 1, limit: $n) { id } }",
      { n: 1 },
      typed,
    ),
    [],
  );
});

await test("a nullable variable into a non-null argument is refused", () => {
  const reasons = judge(
    "query Q($n: Int) { item(required: $n) { id } }",
    { n: 1 },
    typed,
  );
  assert.match(
    reasons.join("; "),
    /Variable "\$n" of type "Int" used in position expecting type "Int!"/u,
  );
});

await test("a list variable into a list argument of the same nullability is accepted", () => {
  assert.deepEqual(
    judge(
      "query Q($ids: [Int]) { item(required: 1, ids: $ids) { id } }",
      { ids: [1] },
      typed,
    ),
    [],
  );
});

await test("a nullable list item into a non-null list item is refused", () => {
  const reasons = judge(
    "query Q($ids: [Int]) { item(required: 1, strictIds: $ids) { id } }",
    { ids: [1] },
    typed,
  );
  assert.match(
    reasons.join("; "),
    /Variable "\$ids" of type "\[Int\]" used in position expecting type "\[Int!\]"/u,
  );
});

await test("a declared but unused variable is refused", () => {
  const reasons = judge(
    "query FamilyChatMessages($roomSlug: String!, $unusedFlag: Boolean) { familyChatMessages(roomSlug: $roomSlug) { nodes { id } } }",
    { roomSlug: "ruang-keluarga" },
  );
  assert.match(reasons.join("; "), /\$unusedFlag/u);
});

await test("a variable sent but not declared is refused", () => {
  const reasons = judge(
    "query FamilyChatMessages($roomSlug: String!) { familyChatMessages(roomSlug: $roomSlug) { nodes { id } } }",
    { limit: 5, roomSlug: "ruang-keluarga" },
  );
  assert.deepEqual(reasons, ["$limit is sent but not declared"]);
});

await test("a non-null Int variable into the nullable limit argument is accepted, so it is not a refusal", () => {
  assert.deepEqual(
    judge(
      "query FamilyChatMessages($roomSlug: String!, $limit: Int!) { familyChatMessages(roomSlug: $roomSlug, limit: $limit) { nodes { id } } }",
      { limit: 5, roomSlug: "ruang-keluarga" },
    ),
    [],
  );
});

await test("a nullable String variable into the non-null roomSlug argument is refused", () => {
  const reasons = judge(
    "query FamilyChatMessages($roomSlug: String) { familyChatMessages(roomSlug: $roomSlug) { nodes { id } } }",
    { roomSlug: "ruang-keluarga" },
  );
  assert.match(
    reasons.join("; "),
    /Variable "\$roomSlug" of type "String" used in position expecting type "String!"/u,
  );
});

await test("a mutation field under a query keyword is refused", () => {
  const reasons = judge(
    "query SendFamilyChatMessage($roomSlug: String!, $clientMessageId: ID!, $body: String!) { sendFamilyChatMessage(roomSlug: $roomSlug, clientMessageId: $clientMessageId, body: $body) { id } }",
    { body: "hi", clientMessageId: "c-1", roomSlug: "ruang-keluarga" },
  );
  assert.match(
    reasons.join("; "),
    /Cannot query field "sendFamilyChatMessage"/u,
  );
});

await test("a subscription field under a query keyword is refused", () => {
  const reasons = judge(
    "query FamilyChatMessageCommitted($roomSlug: String!) { familyChatMessageCommitted(roomSlug: $roomSlug) { id } }",
    { roomSlug: "ruang-keluarga" },
  );
  assert.match(
    reasons.join("; "),
    /Cannot query field "familyChatMessageCommitted"/u,
  );
});

await test("an unknown field on a selected object is refused", () => {
  const reasons = judge(
    "query FamilyChatMessages($roomSlug: String!) { familyChatMessages(roomSlug: $roomSlug) { nodes { bogusField } } }",
    { roomSlug: "ruang-keluarga" },
  );
  assert.match(reasons.join("; "), /bogusField/u);
});

await test("two root fields are refused", () => {
  assert.deepEqual(
    judge(
      "query WebPushConfiguration { webPushConfiguration { available } currentWebPushSubscription { enabled } }",
    ),
    ["2 root fields, not one"],
  );
});

await test("an object root field without a selection is refused", () => {
  const reasons = judge("query WebPushConfiguration { webPushConfiguration }");
  assert.match(reasons.join("; "), /must have a selection/u);
});

await test("a document that does not parse is refused", () => {
  assert.notDeepEqual(judge("query {"), []);
});

await test("a live answer with a non-OK status is refused", () => {
  assert.deepEqual(liveProblems(false, HTTP_SERVER_ERROR, "{}"), ["HTTP 500"]);
});

await test("a live answer with an errors key is refused", () => {
  const reasons = liveProblems(
    true,
    HTTP_OK,
    JSON.stringify({ data: null, errors: [{ message: "boom" }] }),
  );
  assert.equal(reasons.length, 1);
  assert.match(reasons[0] ?? "", /errors/u);
});

await test("a live answer with no data is refused", () => {
  assert.deepEqual(liveProblems(true, HTTP_OK, JSON.stringify({})), [
    "no data",
  ]);
});

await test("a live answer that is not JSON is refused", () => {
  assert.deepEqual(liveProblems(true, HTTP_OK, "not json"), [
    "the body is not JSON",
  ]);
});

await test("a clean live answer is accepted", () => {
  assert.deepEqual(
    liveProblems(
      true,
      HTTP_OK,
      JSON.stringify({ data: { familyChatMessages: { nodes: [] } } }),
    ),
    [],
  );
});

const pushed = new Map([["7", "FamilyChatMessages"]]);
const reply = (ref: string, status: string, response: unknown): string =>
  JSON.stringify([
    "1",
    ref,
    "__absinthe__:control",
    "phx_reply",
    { response, status },
  ]);

await test("a socket reply with status error to a watched push is refused", () => {
  const refusals = replyRefusals(
    reply("7", "error", { reason: "boom" }),
    pushed,
  );
  assert.equal(refusals.length, 1);
  assert.equal(refusals[0]?.operation, "FamilyChatMessages");
});

await test("a socket reply with status ok and an errors key is refused", () => {
  const refusals = replyRefusals(
    reply("7", "ok", { errors: [{ message: "boom" }] }),
    pushed,
  );
  assert.equal(refusals.length, 1);
});

await test("an ok socket reply is accepted, and so is a reply to a push that is not watched", () => {
  assert.deepEqual(
    replyRefusals(reply("7", "ok", { subscriptionId: "s" }), pushed),
    [],
  );
  assert.deepEqual(replyRefusals(reply("9", "error", {}), pushed), []);
});

const push = (result: unknown, event = "subscription:data"): string =>
  JSON.stringify([
    null,
    null,
    "subscription-1",
    event,
    { result, subscriptionId: "subscription-1" },
  ]);

await test("an errored subscription push is refused", () => {
  const reasons = subscriptionRefusals(push({ errors: [{ message: "boom" }] }));
  assert.equal(reasons.length, 1);
  assert.match(reasons[0] ?? "", /errors/u);
});

await test("an errored subscription push sent as a Buffer is refused", () => {
  const reasons = subscriptionRefusals(Buffer.from(push({ errors: [] })));
  assert.equal(reasons.length, 1);
});

await test("a data-only subscription push is accepted", () => {
  assert.deepEqual(
    subscriptionRefusals(
      push({ data: { familyChatMessageCommitted: { id: "1" } } }),
    ),
    [],
  );
});

await test("an errors key outside a subscription push is not judged here", () => {
  assert.deepEqual(subscriptionRefusals(push({ errors: [] }, "phx_reply")), []);
});

await test("a message that is not JSON returns nothing", () => {
  assert.deepEqual(subscriptionRefusals("not json"), []);
  assert.deepEqual(subscriptionRefusals(Buffer.from("{")), []);
});
