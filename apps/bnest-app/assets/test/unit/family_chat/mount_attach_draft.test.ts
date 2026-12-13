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

const PNG = [
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 120,
  156, 99, 248, 207, 192, 0, 0, 3, 1, 1, 0, 201, 254, 146, 239, 0, 0, 0, 0, 73,
  69, 78, 68, 174, 66, 96, 130,
];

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
    composer: { setAttachments: () => {} },
    uploadAttachment,
    discardAttachment: () => Promise.resolve(),
  });
}

async function flushMicrotasks(turns: number): Promise<void> {
  if (turns === 0) return;
  await Promise.resolve();
  await flushMicrotasks(turns - 1);
}

async function pick(files: File[]): Promise<void> {
  const input = asDouble<HTMLInputElement>(
    document.querySelector('[data-role="attach-input"]'),
  );
  Object.defineProperty(input, "files", { configurable: true, value: files });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  // The draft reads each file's bytes (and tries its decoder) before it
  // previews, which takes several microtask turns in this DOM.
  await flushMicrotasks(25);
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
      roomDouble(() => Promise.resolve({ id: "a".repeat(32) })),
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
      roomDouble(() => new Promise(() => {})),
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
    const room = roomDouble(() => Promise.resolve({ id: "a".repeat(32) }));
    wireAttachDraft(room, findElements());

    await pick([new File(["nope"], "notes.txt", { type: "text/plain" })]);
    expect(
      document.querySelector('[data-role="attachment-error"]'),
    ).not.toBeNull();

    clearAttachDraft(room);

    expect(document.querySelector('[data-role="attachment-error"]')).toBeNull();
  });
});
