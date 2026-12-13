import { messageNode } from "../../js/family_chat/message_render.js";
import { wireMessageActions } from "../../js/family_chat/mount_browser_actions.js";
import { STATUS } from "../../js/family_chat/outbox_namespace.js";
import { asDouble } from "./boundary";
import { vi } from "vitest";

// The shared room harness for the action-menu and key-handler specs: a real DOM with one ordinary message (1), one
// message with a link and a table (2), and one failed message (3), wired through `wireMessageActions`.

const BODY_OPEN =
  '<div phx-r class="message-content markdown-body family-chat-message-body" data-role="family-chat-message-body">';

const clock = {
  now: () => 0,
  random: () => 0.5,
  setTimer: () => 0,
  clearTimer: () => {},
};

export interface Harness {
  readonly list: HTMLElement;
  readonly host: HTMLElement;
  readonly liveRegion: HTMLElement;
  readonly store: {
    rovingMove: ReturnType<typeof vi.fn>;
    rovingMoveTo: ReturnType<typeof vi.fn>;
    removePending: ReturnType<typeof vi.fn>;
  };
  readonly outbox: {
    retry: ReturnType<typeof vi.fn>;
    discard: ReturnType<typeof vi.fn>;
  };
  messageOf(id: string): HTMLElement;
}

export function keyDown(
  target: Element,
  key: string,
  shiftKey = false,
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

function sampleList(): HTMLElement {
  const list = document.createElement("ol");
  list.append(
    messageNode(
      {
        id: "1",
        body: "Dinner plan",
        bodyHtml: `${BODY_OPEN}<p>Dinner plan <a href="https://example.test/home">home</a></p></div>`,
        senderDisplayName: "Ayah",
        senderId: "u-ayah",
      },
      { pending: false, currentUserId: "u-me" },
    ),
    messageNode(
      {
        id: "2",
        body: "Menu",
        bodyHtml: `${BODY_OPEN}<table><tr><td>Rice</td></tr></table></div>`,
        senderDisplayName: "Ayah",
        senderId: "u-ayah",
      },
      { pending: false, currentUserId: "u-me" },
    ),
    messageNode(
      {
        id: "3",
        body: "Failed draft",
        senderDisplayName: "Ayah",
        senderId: "u-me",
        status: STATUS.FAILED,
      },
      { pending: true, currentUserId: "u-me" },
    ),
  );
  return list;
}

export function build(): Harness {
  const list = sampleList();
  const host = document.createElement("div");
  host.hidden = true;
  const liveRegion = document.createElement("p");
  const input = document.createElement("textarea");
  document.body.replaceChildren(list, host, liveRegion, input);

  const store = {
    rovingMove: vi.fn<(...args: unknown[]) => unknown>(),
    rovingMoveTo: vi.fn<(...args: unknown[]) => unknown>(),
    removePending: vi.fn<(...args: unknown[]) => unknown>(),
  };
  const outbox = {
    retry: vi.fn<(...args: unknown[]) => unknown>(),
    discard: vi.fn<(...args: unknown[]) => unknown>(() => true),
  };
  const room = { store, replyTarget: null, outbox };
  const elements = asDouble<Parameters<typeof wireMessageActions>[1]>({
    list,
    messageActions: host,
    liveRegion,
    input,
    outboxStatus: document.createElement("p"),
  });
  wireMessageActions(
    asDouble<Parameters<typeof wireMessageActions>[0]>(room),
    elements,
    clock,
  );

  return {
    list,
    host,
    liveRegion,
    store,
    outbox,
    messageOf: (id) => {
      const message = list.querySelector<HTMLElement>(
        `[data-message-id="${id}"]`,
      );
      if (!message) throw new Error(`no message ${id}`);
      return message;
    },
  };
}

export function menuIsOpen(host: HTMLElement): boolean {
  return !host.hidden && host.querySelectorAll('[role="menuitem"]').length > 0;
}
