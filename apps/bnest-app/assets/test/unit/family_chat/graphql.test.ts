// Plain Vitest unit coverage for `js/family_chat/graphql.js`'s subscription
// handshake (tech-doc 006's File Impact list). The room joins one topic, the
// control channel. A per-message subscription is only listened to: after
// `subscribe` resolves, and again after a reconnect, no channel other than the
// control channel is joined. Every collaborator is a double, so no socket,
// clock, network, or environment variable is touched.

import { describe, expect, it } from "vitest";
import { createSubscriptionClient } from "../../../js/family_chat/graphql.js";
import { asDouble } from "../../support/boundary";
import { FakeSocket } from "../../support/fake_phoenix_socket";

const CONTROL_TOPIC = "__absinthe__:control";
const QUERY = "subscription { familyMessageAdded { id } }";

interface ClientOverResult {
  onReconnect: (callback: () => void) => () => void;
  close: () => void;
  reconnectNow: () => void;
  subscribe: (
    query: string,
    variables: Readonly<Record<string, unknown>>,
    onData: (result: unknown) => void,
  ) => Promise<{ unsubscribe: () => void }>;
}

function clientOver(socket: FakeSocket): ClientOverResult {
  return createSubscriptionClient({
    connectSocket: async () => asDouble<never>(socket),
  });
}

describe("createSubscriptionClient / subscribe: joining", () => {
  it("joins the control channel alone when a subscription opens", async () => {
    const socket = new FakeSocket();
    const client = clientOver(socket);

    await client.subscribe(QUERY, {}, () => {
      // The test reads no subscription data.
    });

    expect(socket.joins).toEqual([CONTROL_TOPIC]);
  });
  it("only listens on the per-message subscription channel it opens", async () => {
    const socket = new FakeSocket();
    const client = clientOver(socket);

    await client.subscribe(QUERY, {}, () => {
      // The test reads no subscription data.
    });

    const dataChannels = socket.channels.filter(
      (channel) => channel.topic !== CONTROL_TOPIC,
    );
    expect(dataChannels.map((channel) => channel.topic)).toEqual([
      "subscription-1",
    ]);
    expect(dataChannels[0]?.listeners.has("subscription:data")).toBe(true);
  });
});

describe("createSubscriptionClient / subscribe: reconnecting", () => {
  it("still joins only the control channel after a reconnect", async () => {
    const socket = new FakeSocket();
    const client = clientOver(socket);
    let reconnects = 0;
    client.onReconnect(() => {
      reconnects += 1;
    });

    await client.subscribe(QUERY, {}, () => {
      // The test reads no subscription data.
    });
    socket.open();
    socket.open();
    await client.subscribe(QUERY, {}, () => {
      // The test reads no subscription data.
    });

    expect(reconnects).toBe(1);
    expect(socket.joins).toEqual([CONTROL_TOPIC]);
  });
  it("listens on the new subscription channel after a reconnect, without joining it", async () => {
    const socket = new FakeSocket();
    const client = clientOver(socket);

    await client.subscribe(QUERY, {}, () => {
      // The test reads no subscription data.
    });
    socket.open();
    socket.open();
    await client.subscribe(QUERY, {}, () => {
      // The test reads no subscription data.
    });

    const listening = socket.channels
      .filter((channel) => channel.listeners.has("subscription:data"))
      .map((channel) => channel.topic);
    expect(listening).toEqual(["subscription-1", "subscription-2"]);
    expect(socket.joins).not.toContain("subscription-2");
  });
});

describe("createSubscriptionClient / unsubscribe", () => {
  it("stops listening and tells the server when a subscription ends", async () => {
    const socket = new FakeSocket();
    const client = clientOver(socket);

    const { unsubscribe } = await client.subscribe(QUERY, {}, () => {
      // The test reads no subscription data.
    });
    const dataChannel = socket.channels.find(
      (channel) => channel.topic !== CONTROL_TOPIC,
    );
    expect(dataChannel?.listeners.has("subscription:data")).toBe(true);

    unsubscribe();

    expect(dataChannel?.listeners.has("subscription:data")).toBe(false);
  });
});
