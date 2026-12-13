// Plain Vitest unit coverage for `js/family_chat/outbox.js` (tech-doc 007's
// File Impact list), exercising its public API directly rather than through
// a Gherkin scenario -- edge cases (queue-cap callback wiring, the
// reconnect-driven pause/resume seam, multi-listener `onChange`, auth-expiry
// pausing) that `test/behaviour/family_chat.steps.ts`
// either does not reach at all or reaches only incidentally.
import { describe, expect, it } from "vitest";
import {
  createOutbox,
  hydrateNamespace,
  namespaceKey,
  STATUS,
} from "../../../js/family_chat/outbox.js";
import { createFakeClock } from "../../support/fake_clock";
import { asDouble } from "../../support/boundary";
import { type Persistence, sendId, uniqueIdentity } from "./outbox_support";

/** A row written before replies existed, as it sits in storage. */
function legacyRow(createdAt: number): {
  clientMessageId: string;
  body: string;
  status: string;
  attempt: number;
  retryCount: number;
  createdAt: number;
  nextRetryAt: number;
  timerHandle: undefined;
} {
  return {
    clientMessageId: "legacy-1",
    body: "queued before replies existed",
    status: STATUS.WAITING,
    attempt: 0,
    retryCount: 0,
    createdAt,
    nextRetryAt: 0,
    timerHandle: undefined,
  };
}

describe("queuing a reply: carrying the target", () => {
  it("carries the reply target through to the transport", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const clock = createFakeClock();
    const seen: unknown[] = [];
    const outbox = createOutbox({
      userId,
      roomSlug,
      clock,
      // eslint-disable-next-line @typescript-eslint/require-await -- the contract this function implements returns a Promise
      transport: async (message) => {
        seen.push(message.replyToMessageId);
        return { ok: true, message: { id: "server-1" } };
      },
    });

    await outbox.send("Oke, aku siapin", { replyToMessageId: "41" });
    await outbox.send("Dinner is ready");

    expect(seen).toEqual(["41", undefined]);
  });
});

describe("queuing a reply: surviving a round trip", () => {
  it("survives a persistence round trip with its target", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const clock = createFakeClock();
    const rows = new Map<string, Record<string, unknown>>();
    const persistence: Persistence = {
      // eslint-disable-next-line @typescript-eslint/require-await -- the contract this function implements returns a Promise
      loadAll: async () => asDouble<never>(Array.from(rows.values())),
      save: (_ns, message) => {
        rows.set(message.clientMessageId, { ...message });
      },
      remove: (_ns: string, clientMessageId: string) => {
        rows.delete(clientMessageId);
      },
      clear: () => rows.clear(),
    };

    const outbox = createOutbox({
      userId,
      roomSlug,
      clock,
      persistence,
      transport: () => new Promise(() => {}),
    });

    const id = await sendId(outbox, "Oke, aku siapin", {
      replyToMessageId: "41",
    });

    expect(rows.get(id)?.["replyToMessageId"]).toBe("41");
  });
});

describe("queuing a reply: a legacy row", () => {
  it("drains a legacy record with no target as an ordinary message", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const clock = createFakeClock();
    const seen: { body: string; replyToMessageId?: string }[] = [];

    // A row written before this feature existed: no `replyToMessageId` key
    // at all, which is exactly how a non-reply is stored today. The two are
    // indistinguishable by design, so a legacy row needs no upgrade path.
    const legacy = legacyRow(clock.now());

    const persistence = {
      // eslint-disable-next-line @typescript-eslint/require-await -- the persistence contract returns a Promise
      loadAll: async () => [legacy],
      save: () => {},
      remove: () => {},
      clear: () => {},
    };

    // Hydration happens before construction, exactly as `family_chat.js`
    // sequences it, so `resumeOnOpen` sees the restored row immediately.
    await hydrateNamespace(namespaceKey(userId, roomSlug), persistence);

    const outbox = createOutbox({
      userId,
      roomSlug,
      clock,
      persistence,
      // eslint-disable-next-line @typescript-eslint/require-await -- the contract this function implements returns a Promise
      transport: async (message: {
        body: string;
        replyToMessageId?: string;
      }) => {
        seen.push(message);
        return { ok: true, message: { id: "server-legacy" } };
      },
    });

    await outbox.waitForStatus("legacy-1", STATUS.SENT);

    expect(seen).toHaveLength(1);
    expect(seen[0]?.body).toBe("queued before replies existed");
    expect("replyToMessageId" in asDouble<object>(seen[0])).toBe(false);
  });
});
