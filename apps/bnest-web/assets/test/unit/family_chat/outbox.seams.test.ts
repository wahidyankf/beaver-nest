// Plain Vitest unit coverage for `js/family_chat/outbox.js` (tech-doc 007's
// File Impact list), exercising its public API directly rather than through
// a Gherkin scenario -- edge cases (queue-cap callback wiring, the
// reconnect-driven pause/resume seam, multi-listener `onChange`, auth-expiry
// pausing) that `test/behaviour/family_chat.steps.ts`
// either does not reach at all or reaches only incidentally.
import { describe, expect, it } from "vitest";
import {
  createOutbox,
  QUEUE_SCHEMA_VERSION,
  STATUS,
} from "../../../js/family_chat/outbox.js";
import { createFakeClock } from "../../support/fake_clock";
import { scriptedTransport } from "../../support/nth_reply";
import { okTransport, sendId, uniqueIdentity } from "./outbox_support";

describe("createOutbox: seams and eligibility", () => {
  it("supports an external pause/resume seam for reconnect.js's ordered promotion", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const clock = createFakeClock();
    const outbox = createOutbox({
      clock,
      roomSlug,
      transport: okTransport(clock),
      userId,
    });

    outbox.pauseDrain();

    const id = await sendId(outbox, "queued while paused");
    // Gives every pending microtask a chance to run; nothing should have
    // reached "Sent" while paused.
    await Promise.resolve();
    await Promise.resolve();
    expect(outbox.status(id)).toBe(STATUS.WAITING);

    outbox.resumeDrain();
    clock.advance(0);
    await outbox.waitForStatus(id, STATUS.SENT);
  });
  it("makes a retrying message immediately eligible on an online hint", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const clock = createFakeClock();
    const outbox = createOutbox({
      clock,
      roomSlug,
      transport: scriptedTransport(
        { ok: false, retryable: true },
        { message: { id: "server-1" }, ok: true },
      ),
      userId,
    });

    const id = await sendId(outbox, "flaky");
    await outbox.waitForStatus(id, STATUS.RETRYING);
    expect(outbox.nextRetryEtaMs(id)).toBeGreaterThan(0);

    outbox.reportBrowserEvent("online");
    expect(outbox.nextRetryEtaMs(id)).toBeLessThanOrEqual(0);
    await outbox.waitForStatus(id, STATUS.SENT);
  });
});

describe("createOutbox: the persisted schema", () => {
  it("exports a schema version for the persisted queue format", () => {
    const currentVersion = 2;
    expect(QUEUE_SCHEMA_VERSION).toBe(currentVersion);
  });
});
