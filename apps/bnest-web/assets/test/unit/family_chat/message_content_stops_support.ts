import { messageNode } from "../../../js/family_chat/message_render.js";

export const BODY_OPEN =
  '<div phx-r class="message-content markdown-body family-chat-message-body" data-role="family-chat-message-body">';

export const LINK_TABLE_CODE_HTML = `${BODY_OPEN}<p><a href="https://example.test/home">home</a></p><table><tr><td>Rice</td></tr></table><pre><code>rice for four</code></pre><ul><li><input type="checkbox" disabled> task</li></ul></div>`;

export function messageWith(
  id: string,
  bodyHtml: string,
  replyTo?: Readonly<{
    id: string;
    senderDisplayName: string;
    bodyPreview: string;
  }>,
): HTMLLIElement {
  return messageNode(
    {
      body: `message ${id}`,
      bodyHtml,
      id,
      replyTo: replyTo ?? null,
      senderDisplayName: "Ayah",
      senderId: "u-ayah",
    },
    { currentUserId: "u-me", pending: false },
  );
}

/**
 * A list of committed messages, the last one the newest.
 *
 * @param {...HTMLElement} items - The messages, oldest first.
 * @returns {HTMLElement} The list element.
 */
export function listOf(...items: readonly HTMLElement[]): HTMLElement {
  const list = document.createElement("ol");
  list.append(...items);
  document.body.replaceChildren(list);
  return list;
}

export function itemsOf(list: HTMLElement): HTMLElement[] {
  return [
    ...list.querySelectorAll<HTMLElement>('[data-role="family-chat-message"]'),
  ];
}

export function within(item: HTMLElement, selector: string): HTMLElement {
  const element = item.querySelector<HTMLElement>(selector);
  if (!element) {
    throw new Error(`no ${selector} in the message`);
  }
  return element;
}

/**
 * Declares an element as overflowing its box, the way a browser measures a wide table, code block or picture.
 *
 * @param {HTMLElement} element - The element to declare as overflowing.
 */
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

/**
 * Declares an element as exactly its box: no overflow, so a browser would not stop on it.
 *
 * @param {HTMLElement} element - The element to declare as fitting its box.
 */
export function fits(element: HTMLElement): void {
  Object.defineProperty(element, "scrollWidth", {
    configurable: true,
    value: 300,
  });
  Object.defineProperty(element, "clientWidth", {
    configurable: true,
    value: 300,
  });
}
