// Plain Vitest unit coverage for what the room draws, right after its history
// loads, for the sends the outbox resumed on construction. A resumed send can
// reach the server after the history page was read but before the room
// renders: it is then Sent, no longer pending, and in no history page --
// the room must still show its committed message, once.

import { describe, expect, it } from "vitest";
import { createOutbox, STATUS } from "../../../js/family_chat/outbox.js";
import { renderResumedPendingMessages } from "../../../js/family_chat/mount_browser_composer.js";
import { createFakeClock } from "../../support/fake_clock";
import { asDouble } from "../../support/boundary";

function storeDouble(): {
  calls: { kind: string; id: string; message?: { id: string } }[];
  store: {
    renderPending: (message: { clientMessageId: string }) => number;
    updatePendingStatus: () => void;
    reconcile: (id: string, message: { id: string }) => number;
  };
} {
  const calls: { kind: string; id: string; message?: { id: string } }[] = [];
  return {
    calls,
    store: {
      renderPending: (message: { clientMessageId: string }) =>
        calls.push({ kind: "pending", id: message.clientMessageId }),
      updatePendingStatus: () => {},
      reconcile: (id: string, message: { id: string }) =>
        calls.push({ kind: "reconcile", id, message }),
    },
  };
}

/** The id of a message the outbox accepted; a refusal stops the scenario with its reason. */
function requireSent(id: string | null | undefined, refusal: string): string {
  if (!id) throw new Error(refusal);
  return id;
}

describe("rendering the sends a reopened room resumed", () => {
  it("shows the committed message of a resumed send that reached Sent before the room rendered", async () => {
    const clock = createFakeClock();
    const outbox = createOutbox({
      userId: "test-user-resumed-render",
      roomSlug: "ruang-keluarga",
      clock,
      transport: ({ clientMessageId, body }) =>
        Promise.resolve({
          ok: true as const,
          message: { id: `server-${clientMessageId}`, body },
        }),
    });
    const id = requireSent(
      await outbox.send("Sent while the history loaded"),
      "the outbox refused the message",
    );
    await outbox.waitForStatus(id, STATUS.SENT);
    expect(outbox.pendingMessages()).toEqual([]);

    const { calls, store } = storeDouble();
    renderResumedPendingMessages(
      asDouble<never>({
        outbox,
        store,
        history: { noteArrival: () => {} },
      }),
      asDouble<never>({ outboxStatus: { textContent: "" } }),
    );

    expect(calls).toEqual([
      {
        kind: "reconcile",
        id,
        message: {
          id: `server-${id}`,
          body: "Sent while the history loaded",
        },
      },
    ]);
  });
});

describe("rendering a resumed photo send", () => {
  it("draws the queued photo message with its attachments", async () => {
    const clock = createFakeClock();
    const outbox = createOutbox({
      userId: "test-user-resumed-photo",
      roomSlug: "ruang-keluarga",
      clock,
      transport: () => new Promise(() => {}),
    });
    const blob = new Blob(["photo"], { type: "image/png" });
    requireSent(
      await outbox.send("", {
        attachmentIds: ["a".repeat(32)],
        attachmentBlobs: [blob],
      }),
      "the outbox refused the photo message",
    );

    const rendered: { attachmentIds?: string[]; attachments?: unknown[] }[] =
      [];
    renderResumedPendingMessages(
      asDouble<never>({
        outbox,
        store: {
          renderPending: (message: (typeof rendered)[number]) => {
            rendered.push(message);
            return 1;
          },
          updatePendingStatus: () => {},
          reconcile: () => 0,
        },
        history: { noteArrival: () => {} },
      }),
      asDouble<never>({ outboxStatus: { textContent: "" } }),
    );

    expect(rendered).toHaveLength(1);
    expect(rendered[0]?.attachmentIds).toEqual(["a".repeat(32)]);
    expect(rendered[0]?.attachments).toEqual([{ id: "a".repeat(32), blob }]);
  });
});
