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

// A server attachment id is 32 characters long.
const ID_LENGTH = 32;

function storeDouble(): {
  calls: { kind: string; id: string; message?: { id: string } }[];
  store: {
    renderPending: (message: Readonly<{ clientMessageId: string }>) => number;
    updatePendingStatus: () => void;
    reconcile: (id: string, message: Readonly<{ id: string }>) => number;
  };
} {
  const calls: { kind: string; id: string; message?: { id: string } }[] = [];
  return {
    calls,
    store: {
      reconcile: (id: string, message: Readonly<{ id: string }>) =>
        calls.push({ id, kind: "reconcile", message }),
      renderPending: (message: Readonly<{ clientMessageId: string }>) =>
        calls.push({ id: message.clientMessageId, kind: "pending" }),
      updatePendingStatus: () => {
        // The double records nothing.
      },
    },
  };
}

/**
 * The id of a message the outbox accepted; a refusal stops the scenario with its reason.
 *
 * @param {string | null | undefined} id - The id the outbox returned.
 * @param {string} refusal - The reason the scenario stops with when the outbox refused.
 * @returns {string} The accepted message id.
 */
function requireSent(id: string | null | undefined, refusal: string): string {
  if (id === null || id === undefined || id === "") {
    throw new Error(refusal);
  }
  return id;
}

describe("rendering the sends a reopened room resumed", () => {
  it("shows the committed message of a resumed send that reached Sent before the room rendered", async () => {
    const clock = createFakeClock();
    const outbox = createOutbox({
      clock,
      roomSlug: "ruang-keluarga",
      transport: async ({ clientMessageId, body }) => ({
        message: { body, id: `server-${clientMessageId}` },
        ok: true as const,
      }),
      userId: "test-user-resumed-render",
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
        history: {
          noteArrival: () => {
            // The double records nothing.
          },
        },
        outbox,
        store,
      }),
      asDouble<never>({ outboxStatus: { textContent: "" } }),
    );

    expect(calls).toEqual([
      {
        id,
        kind: "reconcile",
        message: {
          body: "Sent while the history loaded",
          id: `server-${id}`,
        },
      },
    ]);
  });
});

describe("rendering a resumed photo send", () => {
  it("draws the queued photo message with its attachments", async () => {
    const clock = createFakeClock();
    const outbox = createOutbox({
      clock,
      roomSlug: "ruang-keluarga",
      transport: async () =>
        new Promise(() => {
          // Never settles, so the call stays pending.
        }),
      userId: "test-user-resumed-photo",
    });
    const blob = new Blob(["photo"], { type: "image/png" });
    requireSent(
      await outbox.send("", {
        attachmentBlobs: [blob],
        attachmentIds: ["a".repeat(ID_LENGTH)],
      }),
      "the outbox refused the photo message",
    );

    const rendered: Readonly<{
      attachmentIds?: readonly string[];
      attachments?: readonly unknown[];
    }>[] = [];
    renderResumedPendingMessages(
      asDouble<never>({
        history: {
          noteArrival: () => {
            // The double records nothing.
          },
        },
        outbox,
        store: {
          reconcile: () => 0,
          renderPending: (message: (typeof rendered)[number]) => {
            rendered.push(message);
            return 1;
          },
          updatePendingStatus: () => {
            // The double records nothing.
          },
        },
      }),
      asDouble<never>({ outboxStatus: { textContent: "" } }),
    );

    expect(rendered).toHaveLength(1);
    expect(rendered[0]?.attachmentIds).toEqual(["a".repeat(ID_LENGTH)]);
    expect(rendered[0]?.attachments).toEqual([
      { blob, id: "a".repeat(ID_LENGTH) },
    ]);
  });
});
