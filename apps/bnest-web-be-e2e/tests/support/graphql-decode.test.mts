import assert from "node:assert/strict";
import test from "node:test";
import {
  committedMessageOf,
  dataField,
  decodedResponse,
  familyChatMessagesResultOf,
  graphQlEnvelope,
  selectedPageNodes,
  sendFamilyChatMessageResultOf,
} from "./graphql-answers.mts";
import { introspectedFieldNames, introspectionOf } from "./public-schema.mts";

// Fake answers in the shapes the server sends, and malformed ones, for the readers the e2e steps use. The e2e suite
// needs the live server, so these are what run the readers without it.

const quote = {
  bodyPreview: "Nanti aku jemput",
  id: "7",
  senderDisplayName: "Parent",
  senderKind: "member",
};

const message = {
  attachmentIds: ["a1"],
  body: "Oke, aku siapin",
  bodyHtml: "<p>Oke, aku siapin</p>",
  committedAt: "2026-01-01T00:00:00Z",
  id: "8",
  replyTo: quote,
  roomSlug: "ruang-keluarga",
  senderDisplayName: "Child",
  senderId: "user-1",
  senderKind: "member",
};

const refusal = {
  extensions: { code: "VALIDATION_FAILED" },
  message: "The request is invalid.",
};

await test("the envelope keeps data and the listed errors as the server sent them", () => {
  const body = { data: { sendFamilyChatMessage: null }, errors: [refusal] };
  const envelope = graphQlEnvelope(body);
  // The error objects themselves are kept, not copies.
  assert.deepEqual(
    envelope.errors?.map((error) => error === refusal),
    [true],
  );
  assert.deepEqual(envelope, body);
});

await test("the envelope keeps null data and leaves absent data and errors absent", () => {
  assert.deepEqual(graphQlEnvelope({ data: null }), { data: null });
  assert.deepEqual(graphQlEnvelope({ errors: [refusal] }), {
    errors: [refusal],
  });
  assert.equal("data" in graphQlEnvelope({ errors: [refusal] }), false);
  assert.equal("errors" in graphQlEnvelope({ data: {} }), false);
});

await test("an answer that is not a JSON object is refused by name", () => {
  for (const body of [null, "refused", [], 1]) {
    assert.throws(() => graphQlEnvelope(body), {
      message: /the GraphQL answer is not a JSON object/u,
      name: "TypeError",
    });
  }
});

await test("errors that are not a list of messages are refused by name", () => {
  assert.throws(() => graphQlEnvelope({ errors: refusal }), {
    message: /errors are not a list/u,
    name: "TypeError",
  });
  assert.throws(() => graphQlEnvelope({ errors: [{ extensions: {} }] }), {
    message: /carries no message/u,
    name: "TypeError",
  });
  assert.throws(
    () => graphQlEnvelope({ errors: [{ extensions: "code", message: "x" }] }),
    { message: /carries no message/u, name: "TypeError" },
  );
});

await test("a decoded answer reads only present, non-null data and keeps its errors", () => {
  const seen: unknown[] = [];
  const decode = (data: unknown): string => {
    seen.push(data);
    return "read";
  };
  assert.deepEqual(decodedResponse({ data: null, errors: [refusal] }, decode), {
    data: null,
    errors: [refusal],
  });
  assert.deepEqual(decodedResponse({ errors: [refusal] }, decode), {
    errors: [refusal],
  });
  assert.deepEqual(decodedResponse({ data: { field: 1 } }, decode), {
    data: "read",
  });
  assert.deepEqual(seen, [{ field: 1 }]);
});

await test("a data field is read from a data object and is undefined without one", () => {
  assert.equal(dataField({ data: { field: 1 } }, "field"), 1);
  assert.equal(dataField({ data: null }, "field"), undefined);
  assert.equal(dataField({}, "field"), undefined);
});

await test("a send result is the sent message or null, and any other shape fails by name", () => {
  assert.deepEqual(
    sendFamilyChatMessageResultOf({ sendFamilyChatMessage: message }),
    { sendFamilyChatMessage: message },
  );
  assert.deepEqual(
    sendFamilyChatMessageResultOf({
      sendFamilyChatMessage: { ...message, replyTo: null },
    }),
    { sendFamilyChatMessage: { ...message, replyTo: null } },
  );
  assert.deepEqual(
    sendFamilyChatMessageResultOf({ sendFamilyChatMessage: null }),
    { sendFamilyChatMessage: null },
  );
  const { senderId: _senderId, ...withoutSender } = message;
  for (const malformed of [
    {},
    { sendFamilyChatMessage: withoutSender },
    { sendFamilyChatMessage: { ...message, id: 8 } },
    { sendFamilyChatMessage: { ...message, attachmentIds: [1] } },
    { sendFamilyChatMessage: { ...message, replyTo: { id: "7" } } },
  ]) {
    assert.throws(() => sendFamilyChatMessageResultOf(malformed), {
      message: /the send answered no family chat message/u,
      name: "TypeError",
    });
  }
});

await test("a message page is its checked nodes and flags, or null, and any other shape fails by name", () => {
  const { attachmentIds: _ids, bodyHtml: _html, ...node } = message;
  const page = { hasNewer: false, hasOlder: true, nodes: [node] };
  assert.deepEqual(familyChatMessagesResultOf({ familyChatMessages: page }), {
    familyChatMessages: page,
  });
  assert.deepEqual(familyChatMessagesResultOf({ familyChatMessages: null }), {
    familyChatMessages: null,
  });
  assert.throws(() => familyChatMessagesResultOf({}), {
    message: /holds no family chat message page/u,
    name: "TypeError",
  });
  assert.throws(
    () =>
      familyChatMessagesResultOf({
        familyChatMessages: { hasOlder: true, nodes: [] },
      }),
    { message: /no hasOlder or hasNewer flag/u, name: "TypeError" },
  );
  assert.throws(
    () =>
      familyChatMessagesResultOf({
        familyChatMessages: { ...page, nodes: [{ id: "1" }] },
      }),
    { message: /node is not a message/u, name: "TypeError" },
  );
});

await test("selected page nodes are the nodes as sent, none without data, and a missing page fails by name", () => {
  assert.deepEqual(
    selectedPageNodes({
      data: { familyChatMessages: { nodes: [{ id: "1" }, { id: "2" }] } },
    }),
    [{ id: "1" }, { id: "2" }],
  );
  assert.deepEqual(selectedPageNodes({ errors: [refusal] }), []);
  assert.deepEqual(selectedPageNodes({ data: null }), []);
  assert.throws(
    () => selectedPageNodes({ data: { familyChatMessages: null } }),
    {
      message: /holds no family chat message page/u,
      name: "TypeError",
    },
  );
  assert.throws(
    () => selectedPageNodes({ data: { familyChatMessages: { nodes: [1] } } }),
    { message: /node is not an object/u, name: "TypeError" },
  );
});

await test("a subscription event yields its committed message, and any other event fails by name", () => {
  assert.equal(
    committedMessageOf({
      result: { data: { familyChatMessageCommitted: message } },
    }),
    message,
  );
  for (const event of [
    null,
    {},
    { result: { data: { familyChatMessageCommitted: null } } },
    { result: { data: { familyChatMessageCommitted: { id: "8" } } } },
  ]) {
    assert.throws(() => committedMessageOf(event), {
      message: /carries no committed family chat message/u,
      name: "TypeError",
    });
  }
});

await test("an introspection answer yields its mutation fields, and a malformed one fails by name", () => {
  const typeRef = {
    kind: "NON_NULL",
    name: null,
    ofType: {
      kind: "LIST",
      name: null,
      ofType: {
        kind: "NON_NULL",
        name: null,
        ofType: { kind: "SCALAR", name: "ID" },
      },
    },
  };
  const field = {
    args: [{ name: "roomSlug", type: typeRef }],
    name: "sendFamilyChatMessage",
    type: { kind: "OBJECT", name: "FamilyChatMessage", ofType: null },
  };
  assert.deepEqual(
    introspectionOf({ __schema: { mutationType: { fields: [field] } } }),
    { __schema: { mutationType: { fields: [field] } } },
  );
  assert.deepEqual(introspectionOf({ __schema: { mutationType: null } }), {
    __schema: { mutationType: null },
  });
  assert.throws(() => introspectionOf({ __schema: {} }), {
    message: /lists no mutation fields/u,
    name: "TypeError",
  });
  assert.throws(
    () =>
      introspectionOf({
        __schema: {
          mutationType: { fields: [{ ...field, type: { kind: "OBJECT" } }] },
        },
      }),
    { message: /mutation field is malformed/u, name: "TypeError" },
  );
});

await test("an introspected type's field names are read in order, and a nameless field fails by name", () => {
  assert.deepEqual(
    introspectedFieldNames({
      fields: [{ name: "enabled" }, { name: "expirationTime" }],
    }),
    ["enabled", "expirationTime"],
  );
  assert.deepEqual(introspectedFieldNames(null), []);
  assert.deepEqual(introspectedFieldNames({ fields: null }), []);
  assert.throws(() => introspectedFieldNames({ fields: [{}] }), {
    message: /has no name/u,
    name: "TypeError",
  });
  assert.throws(() => introspectedFieldNames("WebPushSubscription"), {
    message: /is not an object/u,
    name: "TypeError",
  });
});
