// The subscription client over the real phoenix client. A fake transport speaks phoenix's JSON wire protocol, and the
// fake server answers the subscription document after a delay, as a slow network does. A reply that comes after the
// client gave up on it must not leave a subscription open on the server, and each committed message must reach the room
// once.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSubscriptionClient } from "../../../js/family_chat/graphql.js";
import { familyChatMessageCommittedSubscription } from "../../../js/family_chat/operations.js";
import { fakeWire } from "../../support/fake_phoenix_wire";

const ROOM = "ruang-keluarga";
const DOCUMENT = familyChatMessageCommittedSubscription();
const VARIABLES = { roomSlug: ROOM };
/** The subscription document's reply comes this long after the client sent the document. */
const LATE_REPLY_MS = 15_000;
/** One step past the late reply: enough for the reply, and for anything it triggers, to arrive. */
const PAST_LATE_REPLY_MS = LATE_REPLY_MS + 1;
/** Milliseconds the test lets pass for a prompt reply to arrive. */
const SETTLE_MS = 10;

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

describe("a subscription whose reply arrives after the client gave up, over the real phoenix client", () => {
  it("is cancelled, so the server holds no subscription for the attempt", async () => {
    const wire = fakeWire((documentNumber) =>
      documentNumber === 1 ? LATE_REPLY_MS : 0,
    );
    const client = createSubscriptionClient({
      connectSocket: async () => wire.socket(),
    });
    const onData = vi.fn<(result: unknown) => void>();

    const outcome = outcomeOf(client.subscribe(DOCUMENT, VARIABLES, onData));
    await vi.advanceTimersByTimeAsync(PAST_LATE_REPLY_MS);

    expect(await outcome).toBe("failed");
    expect(wire.open()).toBe(0);
    wire.publish({ body: "After the late reply", id: "9" });
    expect(onData).not.toHaveBeenCalled();
  });

  it("leaves each committed message delivered once to the next subscription", async () => {
    const wire = fakeWire((documentNumber) =>
      documentNumber === 1 ? LATE_REPLY_MS : 0,
    );
    const client = createSubscriptionClient({
      connectSocket: async () => wire.socket(),
    });
    const abandoned = outcomeOf(
      client.subscribe(DOCUMENT, VARIABLES, vi.fn<(result: unknown) => void>()),
    );
    await vi.advanceTimersByTimeAsync(PAST_LATE_REPLY_MS);
    expect(await abandoned).toBe("failed");
    const onData = vi.fn<(result: unknown) => void>();

    const subscribed = client.subscribe(DOCUMENT, VARIABLES, onData);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    await subscribed;
    wire.publish({ body: "Once", id: "10" });

    expect(wire.open()).toBe(1);
    expect(onData).toHaveBeenCalledTimes(1);
  });
});
