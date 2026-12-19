import { messageNode } from "../../js/family_chat/message_render.js";
import { wireMessageActions } from "../../js/family_chat/mount_browser_actions.js";
import { STATUS } from "../../js/family_chat/outbox_namespace.js";
import { asDouble } from "./boundary";
import { vi } from "vitest";

/** The jitter source's draw: the midpoint, so a jittered wait is its base. */
const MIDPOINT_DRAW = 0.5;

// The shared room harness for the action-menu and key-handler specs: a real DOM with one ordinary message (1), one
// message with a link and a table (2), and one failed message (3), wired through `wireMessageActions`.

const BODY_OPEN =
  '<div phx-r class="message-content markdown-body family-chat-message-body" data-role="family-chat-message-body">';

const clock = {
  clearTimer: (): void => {
    // The harness clock never fires a timer, so there is none to clear.
  },
  now: () => 0,
  random: () => MIDPOINT_DRAW,
  setTimer: () => 0,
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
  messageOf: (id: string) => HTMLElement;
}

export function keyDown(
  target: Element,
  key: string,
  shiftKey = false,
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key,
    shiftKey,
  });
  target.dispatchEvent(event);
  return event;
}

function sampleList(): HTMLElement {
  const list = document.createElement("ol");
  list.append(
    messageNode(
      {
        body: "Dinner plan",
        bodyHtml: `${BODY_OPEN}<p>Dinner plan <a href="https://example.test/home">home</a></p></div>`,
        id: "1",
        senderDisplayName: "Ayah",
        senderId: "u-ayah",
      },
      { currentUserId: "u-me", pending: false },
    ),
    messageNode(
      {
        body: "Menu",
        bodyHtml: `${BODY_OPEN}<table><tr><td>Rice</td></tr></table></div>`,
        id: "2",
        senderDisplayName: "Ayah",
        senderId: "u-ayah",
      },
      { currentUserId: "u-me", pending: false },
    ),
    messageNode(
      {
        body: "Failed draft",
        id: "3",
        senderDisplayName: "Ayah",
        senderId: "u-me",
        status: STATUS.FAILED,
      },
      { currentUserId: "u-me", pending: true },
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
    removePending: vi.fn<(...args: readonly unknown[]) => unknown>(),
    rovingMove: vi.fn<(...args: readonly unknown[]) => unknown>(),
    rovingMoveTo: vi.fn<(...args: readonly unknown[]) => unknown>(),
  };
  const outbox = {
    discard: vi.fn<(...args: readonly unknown[]) => unknown>(() => true),
    retry: vi.fn<(...args: readonly unknown[]) => unknown>(),
  };
  const room = { outbox, replyTarget: null, store };
  const elements = asDouble<Parameters<typeof wireMessageActions>[1]>({
    input,
    list,
    liveRegion,
    messageActions: host,
    outboxStatus: document.createElement("p"),
  });
  wireMessageActions(
    asDouble<Parameters<typeof wireMessageActions>[0]>(room),
    elements,
    clock,
  );

  return {
    host,
    list,
    liveRegion,
    messageOf: (id) => {
      const message = list.querySelector<HTMLElement>(
        `[data-message-id="${id}"]`,
      );
      if (!message) {
        throw new Error(`no message ${id}`);
      }
      return message;
    },
    outbox,
    store,
  };
}

export function menuIsOpen(host: HTMLElement): boolean {
  return (
    host.hidden !== true &&
    host.querySelectorAll('[role="menuitem"]').length > 0
  );
}
