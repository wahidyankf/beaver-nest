import { expect } from "vitest";
import { installChatControls } from "../../js/chat_controls.js";

export const CODEX_PAGE = `
  <button type="button" data-role="chat-options-toggle" aria-expanded="false">Options</button>
  <div data-role="chat-options" class="chat-options"><p>Options body</p></div>
  <div data-role="clear-chat-group" class="clear-chat">
    <button type="button" data-role="clear-chat" aria-expanded="false">Clear chat</button>
    <div data-role="clear-chat-confirm" role="alertdialog" hidden>
      <button type="button" data-role="clear-chat-cancel">Cancel</button>
      <button type="button" data-role="clear-chat-yes">Yes, delete</button>
    </div>
  </div>
  <div data-role="own-message" data-view="rendered">
    <div data-role="markdown-body">Rendered</div>
    <div data-role="user-message-raw">Raw text</div>
    <button type="button" data-role="raw-toggle">Show raw</button>
  </div>`;

export function el(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector);
  if (!found) {
    throw new Error(`missing ${selector}`);
  }
  return found;
}

export function click(selector: string): void {
  el(selector).dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true }),
  );
}

export function pressKey(selector: string, key: string): void {
  el(selector).dispatchEvent(
    new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key }),
  );
}

export function patched(
  open: boolean,
  expanded: string,
): { panel: HTMLDivElement; toggle: HTMLButtonElement } {
  const panel = document.createElement("div");
  panel.dataset["role"] = "chat-options";
  panel.className = open ? "chat-actions is-open" : "chat-actions";
  const toggle = document.createElement("button");
  toggle.dataset["role"] = "chat-options-toggle";
  toggle.setAttribute("aria-expanded", expanded);
  return { panel, toggle };
}

// The listeners live on the document, so the install runs once per file; the groups below share it.
let chatControlsInstalled = false;

export function installChatControlsOnce(): void {
  if (chatControlsInstalled) {
    return;
  }
  chatControlsInstalled = true;
  installChatControls(document);
}

// --- The conversation drawer on a phone --------------------------------------------------------------------------

// The drawer replaces the rail strip below the desktop width: the Chats toggle opens it, the scrim, the close button,
// a conversation entry or Escape closes it, and the desktop width closes it without moving focus.
export const DRAWER_PAGE = `
  <button type="button" data-role="conversations-toggle" aria-expanded="false" aria-controls="conversation-drawer">Chats</button>
  <div data-role="conversation-scrim" class="conversation-scrim"></div>
  <aside data-role="conversation-rail" class="conversation-rail" aria-label="Chats">
    <button type="button" data-role="conversation-close">Close</button>
    <button type="button" data-role="new-conversation">New chat</button>
    <ul>
      <li data-role="conversation-item">
        <a href="/chat?conversation=abc" data-role="select-conversation">First</a>
        <button type="button" data-role="rename-toggle" aria-expanded="false">Rename</button>
      </li>
    </ul>
  </aside>
  <div data-role="clear-chat-group" class="clear-chat">
    <button type="button" data-role="clear-chat" aria-expanded="false">Clear chat</button>
    <div data-role="clear-chat-confirm" role="alertdialog" hidden>
      <button type="button" data-role="clear-chat-cancel">Cancel</button>
      <button type="button" data-role="clear-chat-yes">Yes, delete</button>
    </div>
  </div>
  <textarea data-role="chat-composer"></textarea>`;

/**
 * The toggle, scrim and drawer of the conversation drawer, with a close button inside the drawer.
 *
 * @returns {object} The drawer's toggle, scrim and drawer.
 */
export function drawerElements(): {
  toggle: HTMLButtonElement;
  scrim: HTMLDivElement;
  drawer: HTMLElement;
} {
  const toggle = document.createElement("button");
  toggle.dataset["role"] = "conversations-toggle";
  toggle.setAttribute("aria-expanded", "false");
  const scrim = document.createElement("div");
  scrim.dataset["role"] = "conversation-scrim";
  const close = document.createElement("button");
  close.dataset["role"] = "conversation-close";
  const drawer = document.createElement("aside");
  drawer.dataset["role"] = "conversation-rail";
  drawer.append(close);
  return { drawer, scrim, toggle };
}

// --- The Clear chat confirmation with the options panel (round 3, F1) ---------------------------------------------

export function openConfirmation(): void {
  click("[data-role='chat-options-toggle']");
  click("[data-role='clear-chat']");
  expect(el("[data-role='clear-chat-confirm']").hidden).toBe(false);
}

export function tapOutside(): void {
  document.body.insertAdjacentHTML(
    "beforeend",
    "<p data-role='conversation'>Conversation</p>",
  );
  click("[data-role='conversation']");
}

// The Clear chat group sits inside the options panel, as in chat_live.ex. A tap on it is therefore not a tap outside.
export const PANEL_PAGE = `
  <button type="button" data-role="chat-options-toggle" aria-expanded="false">Options</button>
  <div data-role="chat-options" class="chat-options">
    <div data-role="clear-chat-group" class="clear-chat" phx-update="ignore">
      <button type="button" data-role="clear-chat" aria-expanded="false">Clear chat</button>
      <div data-role="clear-chat-confirm" role="alertdialog" hidden>
        <button type="button" data-role="clear-chat-cancel">Cancel</button>
        <button type="button" data-role="clear-chat-yes">Yes, delete</button>
      </div>
    </div>
  </div>
  <div data-role="own-message" data-view="rendered">
    <div data-role="markdown-body">Rendered</div>
  </div>`;
