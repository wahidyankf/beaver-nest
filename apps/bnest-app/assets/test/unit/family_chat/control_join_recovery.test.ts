// Control-channel recovery for the family chat subscription client (js/family_chat/graphql.js). The socket double answers
// joins the way phoenix does: a refused or timed-out join is rejoined by the channel until the client leaves it.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSubscriptionClient } from "../../../js/family_chat/graphql.js";
import { familyChatMessageCommittedSubscription } from "../../../js/family_chat/operations.js";
import { asDouble } from "../../support/boundary";
import type {
  Member,
  ServerMessage,
} from "../../support/graphql_server_schema";
import {
  PHOENIX_JOIN_TIMEOUT_MS,
  createSocketServer,
} from "../../support/graphql_server_socket";

type SocketServer = ReturnType<typeof createSocketServer>;

const CONTROL_TOPIC = "__absinthe__:control";
const ROOM = "ruang-keluarga";
const DOCUMENT = familyChatMessageCommittedSubscription();
const VARIABLES = { roomSlug: ROOM };
const MEMBER = asDouble<Member>({ id: "u-me", kind: "user" });
/** Long enough for a refusing server to be asked again, were the channel still rejoining. */
const ONE_MINUTE_MS = 60_000;
/** One millisecond past the join timeout, so a timed-out join has been reported as timed out. */
const PAST_TIMEOUT_MS = PHOENIX_JOIN_TIMEOUT_MS + 1;
const ONE_MS = 1;

/**
 * A committed message the room's subscription delivers.
 * @param {string} id
 * @param {string} body
 * @returns {ServerMessage}
 */
function committedMessage(id: string, body: string): ServerMessage {
  return asDouble<ServerMessage>({
    attachmentIds: [],
    body,
    committedAt: "2026-12-29T00:00:00Z",
    id,
    insertedAt: "2026-12-29T00:00:00Z",
    replyTo: null,
    roomSlug: ROOM,
    senderDisplayName: "Ayah",
    senderId: "u-ayah",
    senderKind: "user",
  });
}

/**
 * How many control-channel join frames every socket the client opened has sent.
 * @param {readonly {readonly joins: readonly string[]}[]} records
 * @returns {number}
 */
function controlJoinFrames(
  records: readonly { readonly joins: readonly string[] }[],
): number {
  return records.reduce(
    (total, record) =>
      total + record.joins.filter((topic) => topic === CONTROL_TOPIC).length,
    0,
  );
}

/**
 * @param {SocketServer["connectorFor"]} connectorFor
 * @returns {ReturnType<typeof createSubscriptionClient>}
 */
function clientOn(
  connectorFor: SocketServer["connectorFor"],
): ReturnType<typeof createSubscriptionClient> {
  return createSubscriptionClient({
    connectSocket: asDouble<never>(connectorFor(MEMBER)),
  });
}

/**
 * Whether a subscribe gave the client a subscription, or was refused or timed out.
 * @param {Promise<unknown>} pending
 * @returns {Promise<"subscribed" | "failed">}
 */
async function outcomeOf(
  pending: Promise<unknown>,
): Promise<"subscribed" | "failed"> {
  try {
    await pending;
    return "subscribed";
  } catch {
    return "failed";
  }
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a subscription whose reply comes after the client gave up", () => {
  it("is cancelled, so the server keeps no subscription open for it", async () => {
    const sockets = createSocketServer(() => []);
    sockets.enablePhoenixRetries();
    sockets.holdDocReplies();
    const client = clientOn(sockets.connectorFor);
    const onData = vi.fn<(result: unknown) => void>();

    const outcome = outcomeOf(client.subscribe(DOCUMENT, VARIABLES, onData));
    await vi.advanceTimersByTimeAsync(PAST_TIMEOUT_MS);
    // The server took the document; its reply is still on its way.
    expect(sockets.subscriptionCount()).toBe(1);

    sockets.releaseDocReplies();
    await vi.advanceTimersByTimeAsync(ONE_MS);
    expect(sockets.subscriptionCount()).toBe(0);
    expect(await outcome).toBe("failed");
    sockets.deliver(ROOM, committedMessage("9", "After the late reply"));
    expect(onData).not.toHaveBeenCalled();
  });
});

describe("the control channel after a failed or unanswered join", () => {
  it("is left when the join is refused, so phoenix does not rejoin it in the background", async () => {
    const sockets = createSocketServer(() => []);
    sockets.enablePhoenixRetries();
    sockets.refuseNextJoins(Number.POSITIVE_INFINITY);

    const outcome = outcomeOf(
      clientOn(sockets.connectorFor).subscribe(
        DOCUMENT,
        VARIABLES,
        vi.fn<(result: unknown) => void>(),
      ),
    );
    await vi.advanceTimersByTimeAsync(ONE_MINUTE_MS);

    expect(await outcome).toBe("failed");
    expect(controlJoinFrames(sockets.records)).toBe(1);
    expect(sockets.openChannels(CONTROL_TOPIC)).toBe(0);
  });

  it("is shared by subscribes that arrive while it is joining, so one socket and one join serve them", async () => {
    const sockets = createSocketServer(() => []);
    const client = clientOn(sockets.connectorFor);

    await Promise.all([
      client.subscribe(DOCUMENT, VARIABLES, vi.fn<(result: unknown) => void>()),
      client.subscribe(DOCUMENT, VARIABLES, vi.fn<(result: unknown) => void>()),
    ]);

    expect(sockets.records).toHaveLength(1);
    expect(controlJoinFrames(sockets.records)).toBe(1);
  });

  it("is left when the join times out, and a later subscribe joins again and receives live messages", async () => {
    // @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A live message still arrives once a failed or timed-out live join has recovered
    const sockets = createSocketServer(() => []);
    sockets.enablePhoenixRetries();
    sockets.holdJoins();
    const client = clientOn(sockets.connectorFor);

    const outcome = outcomeOf(
      client.subscribe(DOCUMENT, VARIABLES, vi.fn<(result: unknown) => void>()),
    );
    await vi.advanceTimersByTimeAsync(PAST_TIMEOUT_MS);
    expect(await outcome).toBe("failed");

    // The stale join answers late: the client has left that channel, so its answer changes nothing.
    sockets.releaseJoins();
    const onData = vi.fn<(result: unknown) => void>();
    await client.subscribe(DOCUMENT, VARIABLES, onData);
    await vi.advanceTimersByTimeAsync(ONE_MINUTE_MS);

    expect(sockets.openChannels(CONTROL_TOPIC)).toBe(1);
    sockets.deliver(ROOM, committedMessage("7", "Live after recovery"));
    expect(onData).toHaveBeenCalledTimes(1);
    expect(onData.mock.calls[0]?.[0]).toMatchObject({
      data: { familyChatMessageCommitted: { id: "7" } },
    });
  });

  it("after one refused join, the next subscribe leaves one open control channel and delivers live messages", async () => {
    // @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A live message still arrives once a failed or timed-out live join has recovered
    const sockets = createSocketServer(() => []);
    sockets.enablePhoenixRetries();
    sockets.refuseNextJoins(1);
    const client = clientOn(sockets.connectorFor);

    expect(
      await outcomeOf(
        client.subscribe(
          DOCUMENT,
          VARIABLES,
          vi.fn<(result: unknown) => void>(),
        ),
      ),
    ).toBe("failed");
    await vi.advanceTimersByTimeAsync(ONE_MINUTE_MS);
    const onData = vi.fn<(result: unknown) => void>();
    await client.subscribe(DOCUMENT, VARIABLES, onData);

    expect(sockets.openChannels(CONTROL_TOPIC)).toBe(1);
    sockets.deliver(ROOM, committedMessage("8", "Live after the refusal"));
    expect(onData).toHaveBeenCalledTimes(1);
  });
});
