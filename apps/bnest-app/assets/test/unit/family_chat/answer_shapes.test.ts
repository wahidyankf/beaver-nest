// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for the answer shapes the family chat reads from the server: a GraphQL error without a
// message or code, a send answer without its message, an HTTP body that is not an object, a subscription reply without
// an id or a refused one, and a page answer without its page.

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSubscriptionClient,
  request,
} from "../../../js/family_chat/graphql.js";
import { messagesPageOf } from "../../../js/family_chat/page_source.js";
import { createRealTransport } from "../../../js/family_chat/transport.js";
import { asDouble } from "../../support/boundary";
import type { Receiver } from "../../support/fake_phoenix_channel";
import { FakeChannel, okReply } from "../../support/fake_phoenix_channel";
import { FakeSocket } from "../../support/fake_phoenix_socket";

const QUERY = "subscription { familyMessageAdded { id attachmentIds } }";

/**
 * A reply that answers "error" with `reason` and ignores every other status.
 *
 * @param {unknown} reason - The error payload.
 * @returns {Receiver} The reply double.
 */
function errorReply(reason: unknown): Receiver {
  const reply: Receiver = {
    receive(status, onReply) {
      if (status === "error") {
        onReply(reason);
      }
      return reply;
    },
  };
  return reply;
}

/**
 * Subscribes once over a socket whose control channel answers with `answer`.
 *
 * @param {Receiver} answer - The control channel's reply to the "doc" push.
 * @returns {Promise<unknown>} The subscription.
 */
async function subscribeWith(answer: Readonly<Receiver>): Promise<unknown> {
  const socket = new FakeSocket();
  socket.channel = (topic: string): FakeChannel => {
    const channel = new FakeChannel(topic, socket);
    channel.push = (event: string): Receiver =>
      event === "doc" ? answer : okReply();
    socket.channels.push(channel);
    return channel;
  };
  const client = createSubscriptionClient({
    connectSocket: async () => asDouble<never>(socket),
  });
  return client.subscribe(QUERY, {}, () => {
    // The test reads no subscription data.
  });
}

/**
 * A send through the real transport, whose request answers with `response`.
 *
 * @param {unknown} response - The GraphQL answer.
 * @returns {Promise<unknown>} The transport result.
 */
async function sendAnswered(response: unknown): Promise<unknown> {
  const transport = createRealTransport("ruang-keluarga", {
    request: async () => asDouble<never>(response),
  });
  return transport({ body: "hello", clientMessageId: "client-1" });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the transport: answers it cannot classify", () => {
  it("retries a send whose error carries no extensions or no code", async () => {
    await expect(
      sendAnswered({ errors: [{ message: "boom" }] }),
    ).resolves.toEqual({ ok: false, retryable: true });
    await expect(
      sendAnswered({ errors: [{ extensions: {}, message: "boom" }] }),
    ).resolves.toEqual({ ok: false, retryable: true });
  });
  it("retries a send whose answer carries no message", async () => {
    await expect(sendAnswered({ data: {} })).resolves.toEqual({
      ok: false,
      retryable: true,
    });
  });
});

describe("the HTTP request: bodies it cannot read", () => {
  it("keeps an answer whose errors are not objects", async () => {
    vi.stubGlobal("fetch", () => ({ json: () => ({ errors: ["boom"] }) }));

    await expect(request("query { ok }", {})).resolves.toEqual({
      errors: ["boom"],
    });
  });
  it("refuses an answer that is not an object", async () => {
    vi.stubGlobal("fetch", () => ({ json: () => null }));

    await expect(request("query { ok }", {})).rejects.toThrow(
      "the GraphQL endpoint answered without a response object",
    );
  });
});

describe("the subscription: replies it cannot use", () => {
  it("fails when the reply carries no subscription id", async () => {
    await expect(subscribeWith(okReply({}))).rejects.toThrow(
      "the subscription reply carried no subscription id",
    );
  });
  it("fails when the server refuses the subscription", async () => {
    await expect(
      subscribeWith(errorReply({ reason: "denied" })),
    ).rejects.toThrow("the subscription was refused");
  });
});

describe("messagesPageOf", () => {
  it("reads no page from an answer whose page is not an object", () => {
    expect(messagesPageOf({ familyChatMessages: null })).toBeNull();
    expect(messagesPageOf(null)).toBeNull();
  });
});
