// Step bindings for the camera rule of chat.feature (tag `@fe-vitest-unit`): the attach menu offers the photo library
// and the camera, and choosing the camera makes the photo input capture from the camera. The menu and the capture
// attribute run the shipped hook `js/chat_attach.js` (`installChatAttach`) on a happy-dom page whose markup mirrors
// the attach control of `chat_live.ex`.
//
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Both composers offer the same attach choices

import { asDom, asDouble, must } from "../support/boundary";
import { Window } from "happy-dom";
import type { StepDefinition, StepHandler } from "./family_chat.steps";
import {
  closeWorld,
  openRoomPage,
  requireWorld,
  settle,
  startWorld,
} from "./support/browser_room";

const registry: StepDefinition[] = [];

function step(
  expression: string,
  handler: (...args: readonly string[]) => void | Promise<void>,
): void {
  const wrapped: StepHandler = async (context, ...args) => {
    await handler(...args);
    return context;
  };
  registry.push({ expression, handler: wrapped });
}

export function codexAttachmentSteps(): readonly StepDefinition[] {
  return registry;
}

let page: AttachPage | null = null;

let hookInstalled = false;

let lastComposerKind: string | null = null;

/** Forgets the page a scenario built; `verify.ts` calls this after every scenario. */
export async function resetCodexAttachments(): Promise<void> {
  page?.window.close();
  page = null;
  hookInstalled = false;
  lastComposerKind = null;
  // The family chat parity example opens a real room; its world comes down
  // with the scenario so the next one starts clean.
  await closeWorld();
}

/**
 * Fails the step when the condition does not hold. Vitest's `expect` without a matcher asserts nothing.
 * @param {boolean} condition - The condition that must hold.
 * @param {string} message - The failure message.
 */
function check(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

interface AttachPage {
  readonly window: Window;
  readonly document: Document;
}

function attachPage(): AttachPage {
  if (page !== null) {
    return page;
  }

  const window = new Window();
  const document = asDouble<Document>(window.document);
  document.body.innerHTML = `
    <form id="chat-composer-form">
      <button type="button" data-role="attach-toggle" aria-haspopup="menu" aria-expanded="false">Attach</button>
      <div data-role="attach-menu" role="menu" hidden>
        <button type="button" data-role="attach-library" role="menuitem">Photo library</button>
        <button type="button" data-role="attach-camera" role="menuitem">Camera</button>
      </div>
      <input type="file" name="images" accept="image/png,image/jpeg,image/gif,image/webp" data-role="attach-input" multiple>
    </form>`;
  const created: AttachPage = { document, window };
  page = created;
  return created;
}

// The shipped hook is loaded on demand, so a missing module fails only the steps that need it.
async function attachPageWithHook(): Promise<AttachPage> {
  const current = attachPage();
  if (!hookInstalled) {
    const { installChatAttach } = await import("../../js/chat_attach.js");
    installChatAttach(current.document);
    hookInstalled = true;
  }
  return current;
}

function menuItems(document: Document): Element[] {
  return [
    ...document.querySelectorAll("[data-role=attach-menu] [role=menuitem]"),
  ];
}

/**
 * The visible text of the element keyboard focus is on, for a failure message.
 * @param {Element | null} element - The focused element, if any.
 * @returns {string} Its text, or a placeholder.
 */
function describeFocus(element: Element | null): string {
  if (element === null) {
    return "nothing";
  }
  return JSON.stringify(element.textContent.trim() || element.tagName);
}

step("the visitor opens the attach menu", async () => {
  const { document } = await attachPageWithHook();
  const toggle = must(
    document.querySelector<HTMLElement>("[data-role=attach-toggle]"),
    "toggle",
  );
  toggle.click();
  check(
    toggle.getAttribute("aria-expanded") === "true",
    "the attach control does not report an open menu",
  );
  check(
    must(
      document.querySelector<HTMLElement>("[data-role=attach-menu]"),
      "the attach menu",
    ).hidden !== true,
    "the attach menu stays hidden after the attach control opens it",
  );
});

step("the attach menu offers {string} and {string}", (library, camera) => {
  const items = menuItems(attachPage().document).map((item) =>
    item.textContent.trim(),
  );
  check(
    items[0] === library && items[1] === camera,
    `the attach menu offers ${JSON.stringify(items)}`,
  );
});

step("the visitor chooses {string} in the attach menu", (choice) => {
  const item = menuItems(attachPage().document).find(
    (element) => element.textContent.trim() === choice,
  );
  check(item !== undefined, `the attach menu has no ${choice} choice`);
  asDom<HTMLElement>(item).click();
});

// A key goes to the element keyboard focus is on, as a browser sends it; the hook's document listener sees it bubble.
step("the visitor presses {string} in the attach menu", (key) => {
  const { window, document } = attachPage();
  const target = document.activeElement ?? document.body;
  // Happy-dom's own event class: the page is not the global document, so its events come from its window.
  const KeyboardEventClass = asDouble<typeof KeyboardEvent>(
    window.KeyboardEvent,
  );
  target.dispatchEvent(
    new KeyboardEventClass("keydown", {
      bubbles: true,
      cancelable: true,
      key,
    }),
  );
});

step("the focus is on the {string} choice", (name) => {
  const active = attachPage().document.activeElement;
  check(
    active?.getAttribute("role") === "menuitem" &&
      active.textContent.trim() === name,
    `focus is on ${describeFocus(active)}, not the ${name} choice`,
  );
});

step("the focus is on the {string} button", (name) => {
  const active = attachPage().document.activeElement;
  check(
    active?.tagName === "BUTTON" && active.textContent.trim() === name,
    `focus is on ${describeFocus(active)}, not the ${name} button`,
  );
});

step("the attach menu is closed", () => {
  const { document } = attachPage();
  const menu = must(
    document.querySelector<HTMLElement>("[data-role=attach-menu]"),
    "menu",
  );
  const toggle = document.querySelector("[data-role=attach-toggle]");
  check(menu.hidden === true, "the attach menu is still open");
  check(
    toggle?.getAttribute("aria-expanded") === "false",
    "the attach control still reports an open menu",
  );
});

step("the photo input captures from the camera", () => {
  const input = attachPage().document.querySelector(
    "input[type=file][data-role=attach-input]",
  );
  check(
    input?.getAttribute("capture") === "environment",
    "the photo input does not capture from the camera",
  );
});

// Shared composer parity (chat.feature): the family chat room and the Codex
// chat offer the same attach choices, through the same shipped hook. The
// family example opens the real room; the codex example drives the mirrored
// attach control above. Both read what their menu renders.
step("the visitor opens the attach menu of the {} composer", async (kind) => {
  lastComposerKind = kind;
  if (kind === "family chat") {
    try {
      requireWorld();
    } catch {
      startWorld();
    }
    const roomPage = await openRoomPage();
    const toggle = must(
      roomPage.document.querySelector<HTMLElement>("[data-role=attach-toggle]"),
      "the family chat attach toggle",
    );
    toggle.click();
    await settle(roomPage);
    return;
  }
  const { document } = await attachPageWithHook();
  must(
    document.querySelector<HTMLElement>("[data-role=attach-toggle]"),
    "toggle",
  ).click();
});

step("its attach menu offers {string} and {string}", (library, camera) => {
  const document =
    lastComposerKind === "family chat"
      ? (requireWorld().active?.document ?? attachPage().document)
      : attachPage().document;
  const items = [
    ...document.querySelectorAll("[data-role=attach-menu] [role=menuitem]"),
  ].map((item) => item.textContent.trim());
  check(
    items[0] === library && items[1] === camera,
    `the ${lastComposerKind} attach menu offers ${JSON.stringify(items)}`,
  );
  const menu = document.querySelector<HTMLElement>("[data-role=attach-menu]");
  check(
    menu !== null && menu.hidden !== true,
    `the ${lastComposerKind} attach menu is not open`,
  );
});
