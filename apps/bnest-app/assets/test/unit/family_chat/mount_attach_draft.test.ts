// @vitest-environment happy-dom
//
// Unit coverage for `mount_attach_draft.js`'s wiring branches the behaviour
// scenarios do not reach: the default (unavailable) uploader, a refusal
// dismissed from its notice, and a preview removed before it uploads.

import { afterEach, describe, expect, it, vi } from "vitest";
import { findElements } from "../../../js/family_chat/elements.js";
import {
  clearAttachDraft,
  wireAttachDraft,
} from "../../../js/family_chat/mount_attach_draft.js";
import { asDouble } from "../../support/boundary";

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
  ),
  (char) => char.codePointAt(0) ?? 0,
);

// A server attachment id is 32 characters long.
const ID_LENGTH = 32;

function roomPage(): void {
  document.body.innerHTML = `
    <div data-role="family-chat-room">
      <div data-role="family-chat-messages"></div>
      <form data-role="family-chat-composer">
        <input type="file" data-role="attach-input" multiple />
        <ul data-role="attachment-previews" hidden></ul>
        <div data-role="attachment-errors" hidden></div>
        <textarea data-role="family-chat-message-input"></textarea>
        <button type="submit" data-role="family-chat-send">Send</button>
        <p data-role="family-chat-remediation" hidden></p>
        <p data-role="family-chat-outbox-status"></p>
        <div data-role="family-chat-reply-strip" hidden>
          <span data-role="family-chat-reply-strip-name"></span>
          <span data-role="family-chat-reply-strip-preview"></span>
          <button type="button" data-role="family-chat-reply-strip-cancel">Cancel</button>
        </div>
      </form>
    </div>`;
}

function roomDouble(
  uploadAttachment?: (file: File) => Promise<{ id: string }>,
): Parameters<typeof wireAttachDraft>[0] {
  return asDouble<Parameters<typeof wireAttachDraft>[0]>({
    composer: {
      setAttachments: () => {
        // The double records nothing.
      },
    },
    discardAttachment: async () => {
      // Discarding succeeds at once.
    },
    uploadAttachment,
  });
}

async function flushMicrotasks(turns: number): Promise<void> {
  if (turns === 0) {
    return;
  }
  await Promise.resolve();
  await flushMicrotasks(turns - 1);
}

async function pick(files: readonly File[]): Promise<void> {
  const input = asDouble<HTMLInputElement>(
    document.querySelector('[data-role="attach-input"]'),
  );
  Object.defineProperty(input, "files", { configurable: true, value: files });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  // The draft reads each file's bytes (and tries its decoder) before it
  // previews, which takes several microtask turns in this DOM.
  const previewTurns = 25;
  await flushMicrotasks(previewTurns);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("wireAttachDraft", () => {
  it("shows a failed preview when no uploader is configured", async () => {
    roomPage();
    wireAttachDraft(roomDouble(), findElements());
    await pick([
      new File([new Uint8Array(PNG)], "a.png", { type: "image/png" }),
    ]);
    expect(
      document.querySelector('[data-role="attachment-retry"]'),
    ).not.toBeNull();
  });

  it("dismisses a refusal notice", async () => {
    roomPage();
    wireAttachDraft(
      roomDouble(async () => ({ id: "a".repeat(ID_LENGTH) })),
      findElements(),
    );

    await pick([new File(["nope"], "notes.txt", { type: "text/plain" })]);
    const dismiss = asDouble<HTMLElement>(
      document.querySelector('[data-role="attachment-dismiss"]'),
    );
    expect(dismiss).not.toBeNull();
    dismiss.click();
    expect(document.querySelector('[data-role="attachment-error"]')).toBeNull();
  });

  it("removes a preview before its upload settles", async () => {
    roomPage();
    wireAttachDraft(
      roomDouble(
        async () =>
          new Promise(() => {
            // Never settles, so the call stays pending.
          }),
      ),
      findElements(),
    );

    await pick([
      new File([new Uint8Array(PNG)], "a.png", { type: "image/png" }),
    ]);
    const remove = asDouble<HTMLElement>(
      document.querySelector('[data-role="attachment-remove"]'),
    );
    expect(remove).not.toBeNull();
    remove.click();
    expect(
      document.querySelector('[data-role="attachment-preview"]'),
    ).toBeNull();
  });
});

describe("wireAttachDraft after a send", () => {
  it("clears refusal alerts when the draft clears", async () => {
    roomPage();
    const room = roomDouble(async () => ({ id: "a".repeat(ID_LENGTH) }));
    wireAttachDraft(room, findElements());

    await pick([new File(["nope"], "notes.txt", { type: "text/plain" })]);
    expect(
      document.querySelector('[data-role="attachment-error"]'),
    ).not.toBeNull();

    clearAttachDraft(room);

    expect(document.querySelector('[data-role="attachment-error"]')).toBeNull();
  });
});
