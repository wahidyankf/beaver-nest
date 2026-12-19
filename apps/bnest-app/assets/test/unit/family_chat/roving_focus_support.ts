import { vi } from "vitest";
import { messageNode } from "../../../js/family_chat/message_render.js";
import { asDom } from "../../support/boundary";

// The first message id; the rest count up from it.
const FIRST_ID = 1000;

export function renderList(count: number): HTMLElement {
  const list = document.createElement("ol");
  for (let index = 0; index < count; index += 1) {
    list.append(
      messageNode(
        {
          body: `Message ${index}`,
          id: String(FIRST_ID + index),
          senderDisplayName: "Ayah",
          senderId: "u-ayah",
        },
        { currentUserId: "u-me", pending: false },
      ),
    );
  }
  return list;
}

export function tabIndexes(list: HTMLElement): number[] {
  return [...list.querySelectorAll('[data-role="family-chat-message"]')].map(
    (item) => asDom<HTMLElement>(item).tabIndex,
  );
}

export function stopId(list: HTMLElement): string | undefined {
  const stop = list.querySelector<HTMLElement>(
    '[data-role="family-chat-message"][tabindex="0"]',
  );
  return stop?.dataset["messageId"];
}

// The content half of the tab group (ADR 003, Decision 6). Each message carries the markup the server renders, so the
// links, tables and code blocks are the real elements a browser would stop on.

const BODY_OPEN =
  '<div phx-r class="message-content markdown-body family-chat-message-body" data-role="family-chat-message-body">';

export function linkedList(count: number): HTMLElement {
  const list = document.createElement("ol");
  for (let index = 0; index < count; index += 1) {
    list.append(
      messageNode(
        {
          body: `Note ${index}`,
          bodyHtml: `${BODY_OPEN}<p>Note ${index} <a href="https://example.test/${index}">link ${index}</a></p></div>`,
          id: String(FIRST_ID + index),
          senderDisplayName: "Ayah",
          senderId: "u-ayah",
        },
        { currentUserId: "u-me", pending: false },
      ),
    );
  }
  document.body.replaceChildren(list);
  return list;
}

export function messageById(list: HTMLElement, id: string): HTMLElement {
  const item = list.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
  if (!item) {
    throw new Error(`no message ${id}`);
  }
  return item;
}

export function overflow(element: HTMLElement): void {
  Object.defineProperty(element, "scrollWidth", {
    configurable: true,
    value: 1000,
  });
  Object.defineProperty(element, "clientWidth", {
    configurable: true,
    value: 300,
  });
}

/** Lets the coalesced MutationObserver callback run. */
export async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}
