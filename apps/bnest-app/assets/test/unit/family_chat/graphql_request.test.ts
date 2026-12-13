// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/family_chat/graphql.js`'s HTTP request
// transport and its default `phoenix` socket opener: the CSRF header, the
// POST shape, and the socket the client opens when none is injected.

import { afterEach, describe, expect, it, vi } from "vitest";

// Types for the channel double; they are erased, so they may sit outside vi.hoisted.
type PushReply =
  | {
      receive: (
        status: string,
        callback: () => void,
      ) => { receive: () => void };
    }
  | { receive: () => void };

interface ChannelDouble {
  readonly topic: string;
  readonly listeners: Set<string>;
  join(): {
    receive: (status: string, callback: () => void) => { receive: () => void };
  };
  push(event: string): PushReply;
  on(event: string): void;
  off(event: string): void;
}

const { createChannel } = vi.hoisted(() => {
  let subscriptions = 0;

  function buildChannel(topic: string): ChannelDouble {
    const listeners = new Set<string>();
    return {
      topic,
      listeners,
      join() {
        return {
          receive: (status: string, callback: () => void) => {
            if (status === "ok") callback();
            return { receive: () => {} };
          },
        };
      },
      push(event: string): PushReply {
        if (event === "doc") {
          subscriptions += 1;
          const subscriptionId = `subscription-${subscriptions}`;
          return {
            receive: (status: string, callback: (payload: unknown) => void) => {
              if (status === "ok") callback({ subscriptionId });
              return { receive: () => {} };
            },
          };
        }
        return { receive: () => {} };
      },
      on(event: string): void {
        listeners.add(event);
      },
      off(event: string): void {
        listeners.delete(event);
      },
    };
  }
  return { createChannel: buildChannel };
});

const { MockSocket } = vi.hoisted(() => {
  class MockSocketDouble {
    static instances: MockSocketDouble[] = [];
    readonly channels: ChannelDouble[] = [];

    readonly path: string;
    constructor(path: string) {
      this.path = path;
      MockSocketDouble.instances.push(this);
    }

    onOpen(): void {}

    connect(): void {}

    disconnect(): void {}

    channel(topic: string): ChannelDouble {
      const channel = createChannel(topic);
      this.channels.push(channel);
      return channel;
    }
  }

  return { MockSocket: MockSocketDouble };
});

vi.mock("phoenix", () => ({ Socket: MockSocket }));

import {
  createSubscriptionClient,
  request,
} from "../../../js/family_chat/graphql.js";
import { asDouble } from "../../support/boundary";
import { nthReply } from "../../support/nth_reply";

afterEach(() => {
  vi.unstubAllGlobals();
  MockSocket.instances.length = 0;
  document.head.innerHTML = "";
});

describe("request", () => {
  it("posts the query with the CSRF token from the page", async () => {
    document.head.innerHTML = `<meta name="csrf-token" content="token-123">`;
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return { json: () => ({ data: { ok: true } }) };
    });

    const result = asDouble<unknown>(
      await request("query { ok }", { room: "ruang-keluarga" }),
    );

    expect(result).toEqual({ data: { ok: true } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("/api/graphql");
    expect(calls[0]?.init.method).toBe("POST");
    expect(
      asDouble<Record<string, string>>(calls[0]?.init.headers)["x-csrf-token"],
    ).toBe("token-123");
    expect(JSON.parse(asDouble<string>(calls[0]?.init.body))).toEqual({
      query: "query { ok }",
      variables: { room: "ruang-keluarga" },
    });
  });

  it("sends an empty CSRF token when the page has no meta tag", async () => {
    vi.stubGlobal("fetch", () => ({
      json: () => ({ data: null }),
    }));
    await request("query { ok }", {});
    expect(document.querySelector("meta[name='csrf-token']")).toBeNull();
  });
});

describe("request: rolled-back slot fallback", () => {
  it("retries without attachmentIds when a rolled-back slot refuses them", async () => {
    const bodies: string[] = [];
    let calls = 0;
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
      calls += 1;
      bodies.push(asDouble<string>(init.body));
      return {
        json: () =>
          nthReply(
            calls,
            {
              errors: [
                { message: "FamilyChatMessage has no field attachmentIds" },
              ],
            },
            { data: { ok: true } },
          ),
      };
    });

    const query = "query {\n  attachmentIds\n}";
    const result = asDouble<unknown>(
      await request(query, { room: "x", attachmentIds: ["a"] }),
    );

    expect(result).toEqual({ data: { ok: true } });
    expect(calls).toBe(2);
    expect(bodies[1]).not.toContain("attachmentIds");
  });
});

describe("createSubscriptionClient with its default socket", () => {
  it("opens a real phoenix socket and subscribes over it", async () => {
    const client = createSubscriptionClient();
    const seen: unknown[] = [];
    const { unsubscribe } = await client.subscribe(
      "subscription { x }",
      {},
      (result) => {
        seen.push(result);
      },
    );

    expect(MockSocket.instances).toHaveLength(1);
    expect(MockSocket.instances[0]?.path).toBe("/api/graphql/socket");
    expect(seen).toEqual([]);
    unsubscribe();
  });
});

function rolledBackSocket(pushedQueries: string[]): unknown {
  let docPushes = 0;
  const handleReceive = (
    status: string,
    callback: (payload?: unknown) => void,
  ): unknown => {
    if (status === "error" && pushedQueries.length === 1) {
      docPushes += 1;
      callback({
        errors: ["FamilyChatMessage has no field attachmentIds"],
      });
    }
    if (status === "ok" && docPushes > 0) callback({ subscriptionId: "sub-1" });
    return { receive: handleReceive };
  };
  const receiver = { receive: handleReceive };
  const controlChannel = {
    join: () => ({
      receive: (status: string, callback: () => void) => {
        if (status === "ok") callback();
        return { receive: () => {} };
      },
    }),
    push: (event: string, payload: { query: string }) => {
      if (event === "doc") pushedQueries.push(payload.query);
      return receiver;
    },
    on: () => {},
    off: () => {},
  };
  return {
    onOpen: () => {},
    connect: () => {},
    channel: () => controlChannel,
  };
}

describe("createSubscriptionClient against a rolled-back slot", () => {
  it("resubscribes without attachmentIds after the slot refuses them", async () => {
    const pushedQueries: string[] = [];
    const client = createSubscriptionClient({
      connectSocket: () =>
        Promise.resolve(asDouble<never>(rolledBackSocket(pushedQueries))),
    });
    const query = "subscription {\n  attachmentIds\n}";
    const { unsubscribe } = await client.subscribe(query, {}, () => {});

    expect(pushedQueries).toHaveLength(2);
    expect(pushedQueries[1]).not.toContain("attachmentIds");
    unsubscribe();
  });
});
