import { asDom, asDouble } from "../../support/boundary";
import { activePage } from "./browser_room.part6";
import {
  focusableAncestor,
  isDisabled,
  keyboardEvent,
  moveFocusByTab,
} from "./browser_room.part10";
import type { Page } from "./browser_room.part1";

/** The keyCode a browser reports while an input method is composing. */
const IME_PROCESS_KEY = 229;
/** Where a pointer lands when a step names no point: inside the first message row. */
const DEFAULT_POINTER_X = 40;
const DEFAULT_POINTER_Y = 80;

/**
 * A key press on whatever holds focus, with the browser's default action
 * for it unless the page cancelled the keydown. `repeat` marks a held key's
 * repeated keydown; `keyCode` is the legacy code (229 for a Safari composition).
 */
/**
 * The browser's default for a key the page did not cancel: focus movement, text entry, a disclosure, or a click.
 * @param {ReturnType<typeof activePage>} page - The page the key is pressed on.
 * @param {HTMLElement} target - The element that received the key.
 * @param {string} key - The key name.
 * @param {Readonly<{ shiftKey: boolean; isComposing: boolean; keyCode: number | undefined }>} options - The key's modifier and composition state.
 */
function applyKeyDefault(
  page: ReturnType<typeof activePage>,
  target: HTMLElement,
  key: string,
  options: Readonly<{
    shiftKey: boolean;
    isComposing: boolean;
    keyCode: number | undefined;
  }>,
): void {
  const disclosure = target.parentElement;
  if (key === "Tab") {
    moveFocusByTab(page.document, options.shiftKey);
  } else if (
    key === "Enter" &&
    target.tagName === "TEXTAREA" &&
    !options.isComposing &&
    options.keyCode !== IME_PROCESS_KEY
  ) {
    asDom<HTMLTextAreaElement>(target).value += "\n";
    target.dispatchEvent(
      asDouble<Event>(new page.window.Event("input", { bubbles: true })),
    );
  } else if (
    (key === "Enter" || key === " ") &&
    target.tagName === "SUMMARY" &&
    disclosure?.tagName === "DETAILS"
  ) {
    // A browser's native default for a disclosure summary: it flips the details and reports a `toggle`.
    disclosure.toggleAttribute("open");
    disclosure.dispatchEvent(asDouble<Event>(new page.window.Event("toggle")));
  } else if (
    (key === "Enter" || key === " ") &&
    target.matches("button, a[href]") &&
    !isDisabled(target)
  ) {
    target.click();
  }
}

export async function pressKey(
  key: string,
  options: Readonly<{
    shiftKey?: boolean;
    isComposing?: boolean;
    repeat?: boolean;
    keyCode?: number;
  }> = {},
): Promise<{ defaultPrevented: boolean }> {
  const page = activePage();
  const { document } = page;
  const target = asDom<HTMLElement>(document.activeElement ?? document.body);
  const shiftKey = options.shiftKey ?? false;
  const isComposing = options.isComposing ?? false;
  const down = keyboardEvent(
    page,
    "keydown",
    key,
    shiftKey,
    isComposing,
    options.repeat ?? false,
    options.keyCode,
  );
  target.dispatchEvent(asDouble<Event>(down));
  if (!down.defaultPrevented) {
    applyKeyDefault(page, target, key, {
      isComposing,
      keyCode: options.keyCode,
      shiftKey,
    });
  }
  target.dispatchEvent(
    asDouble<Event>(keyboardEvent(page, "keyup", key, shiftKey)),
  );
  await new Promise((resolve) => {
    setTimeout(resolve, 1);
  });
  return { defaultPrevented: down.defaultPrevented };
}

/**
 * Typing into whatever holds focus.
 * @param {string} text - The text to type.
 */
export function typeText(text: string): void {
  const page = activePage();
  const target = asDom<HTMLTextAreaElement | null>(page.document.activeElement);
  if (!target || !("value" in target)) {
    throw new Error("nothing that takes text holds focus");
  }
  target.value += text;
  target.dispatchEvent(
    asDouble<Event>(new page.window.Event("input", { bubbles: true })),
  );
}

function pointerEvent(
  page: Page,
  type: string,
  init: Readonly<{ clientX?: number; clientY?: number }> = {},
): InstanceType<Page["window"]["PointerEvent"]> {
  return new page.window.PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? DEFAULT_POINTER_X,
    clientY: init.clientY ?? DEFAULT_POINTER_Y,
    isPrimary: true,
    pointerId: 1,
  });
}

/**
 * A primary pointer goes down on `target`. A browser follows an uncancelled
 * `pointerdown` with `mousedown`, and an uncancelled `mousedown` with moving
 * focus to the nearest focusable ancestor of the target.
 * @param {Element} target - The element the pointer goes down on.
 * @param {Readonly<{ clientX?: number; clientY?: number }>} [init] - Where the pointer lands, in client coordinates.
 * @returns {{ focusMoved: boolean }} Whether the press moved focus.
 */
export function pointerDown(
  target: Element,
  init: Readonly<{ clientX?: number; clientY?: number }> = {},
): { focusMoved: boolean } {
  const page = activePage();
  const down = pointerEvent(page, "pointerdown", init);
  target.dispatchEvent(asDouble<Event>(down));
  if (down.defaultPrevented) {
    return { focusMoved: false };
  }
  const mouse = new page.window.MouseEvent("mousedown", {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? DEFAULT_POINTER_X,
    clientY: init.clientY ?? DEFAULT_POINTER_Y,
  });
  target.dispatchEvent(asDouble<Event>(mouse));
  if (mouse.defaultPrevented) {
    return { focusMoved: false };
  }
  const before = page.document.activeElement;
  const focusable = focusableAncestor(target);
  if (focusable) {
    focusable.focus();
  } else {
    asDom<HTMLElement | null>(page.document.activeElement)?.blur();
  }
  return { focusMoved: page.document.activeElement !== before };
}

export function pointerMove(
  target: Element,
  init: Readonly<{ clientX?: number; clientY?: number }>,
): void {
  const page = activePage();
  target.dispatchEvent(
    asDouble<Event>(pointerEvent(page, "pointermove", init)),
  );
}

export function pointerUp(target: Element): void {
  const page = activePage();
  target.dispatchEvent(asDouble<Event>(pointerEvent(page, "pointerup")));
  target.dispatchEvent(
    asDouble<Event>(
      new page.window.MouseEvent("mouseup", {
        bubbles: true,
      }),
    ),
  );
}

/**
 * A complete click: press, release, and the activation that follows.
 * @param {Element} target - The element to click.
 * @returns {Promise<{ focusMoved: boolean }>} Whether the press moved focus.
 */
export async function clickOn(
  target: Element,
): Promise<{ focusMoved: boolean }> {
  const pressed = pointerDown(target);
  pointerUp(target);
  asDom<HTMLElement>(target).click();
  await new Promise((resolve) => {
    setTimeout(resolve, 1);
  });
  return pressed;
}

// --- Reading the page ------------------------------------------------------------
export function messageRows(page: Page = activePage()): HTMLElement[] {
  return [
    ...page.elements.list.querySelectorAll<HTMLElement>(
      '[data-role="family-chat-message"]',
    ),
  ];
}
