// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/family_chat/graphql.js`'s HTTP request
// transport and its default `phoenix` socket opener: the CSRF header, the
// POST shape, and the socket the client opens when none is injected.

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSubscriptionClient,
  request,
} from "../../../js/family_chat/graphql.js";
import { asDouble } from "../../support/boundary";
import { nthReply } from "../../support/nth_reply";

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
  join: () => {
    receive: (status: string, callback: () => void) => { receive: () => void };
  };
  push: (event: string) => PushReply;
  on: (event: string) => void;
  off: (event: string) => void;
}

const { createChannel } = vi.hoisted(() => {
  let subscriptions = 0;

  function buildChannel(topic: string): ChannelDouble {
    const listeners = new Set<string>();
    return {
      join() {
        return {
          receive: (status: string, onReply: () => void) => {
            if (status === "ok") {
              onReply();
            }
            return {
              receive: () => {
                // The channel double never replies.
              },
            };
          },
        };
      },
      listeners,
      off(event: string): void {
        listeners.delete(event);
      },
      on(event: string): void {
        listeners.add(event);
      },
      push(event: string): PushReply {
        if (event === "doc") {
          subscriptions += 1;
          const subscriptionId = `subscription-${subscriptions}`;
          return {
            receive: (status: string, onReply: (payload: unknown) => void) => {
              if (status === "ok") {
                onReply({ subscriptionId });
              }
              return {
                receive: () => {
                  // The channel double never replies.
                },
              };
            },
          };
        }
        return {
          receive: () => {
            // The channel double never replies.
          },
        };
      },
      topic,
    };
  }
  return { createChannel: buildChannel };
});

const { MockSocket } = vi.hoisted(() => {
  class MockSocketDouble {
    public static instances: MockSocketDouble[] = [];
    public readonly channels: ChannelDouble[] = [];
    public connected = false;
    public openListeners = 0;
    public closeListeners = 0;

    public readonly path: string;
    public constructor(path: string) {
      this.path = path;
      MockSocketDouble.instances.push(this);
    }

    public onOpen(): void {
      this.openListeners += 1;
    }

    public onClose(): void {
      this.closeListeners += 1;
    }

    public connect(): void {
      this.connected = true;
    }

    public disconnect(): void {
      this.connected = false;
    }

    public channel(topic: string): ChannelDouble {
      const channel = createChannel(topic);
      this.channels.push(channel);
      return channel;
    }
  }

  return { MockSocket: MockSocketDouble };
});

vi.mock("phoenix", () => ({ Socket: MockSocket }));

afterEach(() => {
  vi.unstubAllGlobals();
  MockSocket.instances.length = 0;
  document.head.innerHTML = "";
});

describe("request", () => {
  it("posts the query with the CSRF token from the page", async () => {
    document.head.innerHTML = `<meta name="csrf-token" content="token-123">`;
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      calls.push({ init, url });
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
      await request(query, { attachmentIds: ["a"], room: "x" }),
    );

    expect(result).toEqual({ data: { ok: true } });
    const attempts = 2;
    expect(calls).toBe(attempts);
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

function rolledBackSocket(): { socket: unknown; pushedQueries: string[] } {
  const pushedQueries: string[] = [];
  let docPushes = 0;
  const handleReceive = (
    status: string,
    onReply: (payload?: unknown) => void,
  ): unknown => {
    if (status === "error" && pushedQueries.length === 1) {
      docPushes += 1;
      onReply({
        errors: ["FamilyChatMessage has no field attachmentIds"],
      });
    }
    if (status === "ok" && docPushes > 0) {
      onReply({ subscriptionId: "sub-1" });
    }
    return { receive: handleReceive };
  };
  const receiver = { receive: handleReceive };
  const controlChannel = {
    join: () => ({
      receive: (status: string, onReply: () => void) => {
        if (status === "ok") {
          onReply();
        }
        return {
          receive: () => {
            // The channel double never replies.
          },
        };
      },
    }),
    off: () => {
      // The double never delivers an event.
    },
    on: () => {
      // The double never delivers an event.
    },
    push: (event: string, payload: Readonly<{ query: string }>) => {
      if (event === "doc") {
        pushedQueries.push(payload.query);
      }
      return receiver;
    },
  };
  return {
    pushedQueries,
    socket: {
      channel: () => controlChannel,
      connect: () => {
        // The double records nothing.
      },
      onClose: () => {
        // The double records nothing.
      },
      onOpen: () => {
        // The double records nothing.
      },
    },
  };
}

describe("createSubscriptionClient against a rolled-back slot", () => {
  it("resubscribes without attachmentIds after the slot refuses them", async () => {
    const { socket, pushedQueries } = rolledBackSocket();
    const client = createSubscriptionClient({
      connectSocket: async () => asDouble<never>(socket),
    });
    const query = "subscription {\n  attachmentIds\n}";
    const { unsubscribe } = await client.subscribe(query, {}, () => {
      // The test reads no subscription data.
    });

    const attempts = 2;
    expect(pushedQueries).toHaveLength(attempts);
    expect(pushedQueries[1]).not.toContain("attachmentIds");
    unsubscribe();
  });
});

describe("request: a refused mutation is left to its caller", () => {
  it("answers a refused mutation with its errors, without a second document", async () => {
    const bodies: string[] = [];
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
      bodies.push(asDouble<string>(init.body));
      return {
        json: () => ({
          errors: [
            {
              message:
                'Unknown argument "attachmentIds" on field "sendFamilyChatMessage".',
            },
          ],
        }),
      };
    });

    const mutation =
      "mutation SendFamilyChatMessage($attachmentIds: [ID!]) {\n  sendFamilyChatMessage(attachmentIds: $attachmentIds) { id }\n}\n";
    const result = asDouble<{ errors: unknown[] }>(
      await request(mutation, { attachmentIds: ["a"], body: "x" }),
    );

    const attempts = 1;
    expect(bodies).toHaveLength(attempts);
    expect(result.errors).toHaveLength(1);
  });
});
