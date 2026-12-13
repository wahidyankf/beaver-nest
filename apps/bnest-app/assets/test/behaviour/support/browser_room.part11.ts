import { asDom, asDouble } from "../../support/boundary";
import { activePage } from "./browser_room.part6";
import {
  focusableAncestor,
  isDisabled,
  keyboardEvent,
  moveFocusByTab,
} from "./browser_room.part10";
import { type Page } from "./browser_room.part1";

/**
 * A key press on whatever holds focus, with the browser's default action
 * for it unless the page cancelled the keydown. `repeat` marks a held key's
 * repeated keydown; `keyCode` is the legacy code (229 for a Safari composition).
 */
/** The browser's default for a key the page did not cancel: focus movement, text entry, a disclosure, or a click. */
function applyKeyDefault(
  page: ReturnType<typeof activePage>,
  target: HTMLElement,
  key: string,
  options: {
    shiftKey: boolean;
    isComposing: boolean;
    keyCode: number | undefined;
  },
): void {
  const disclosure = target.parentElement;
  if (key === "Tab") {
    moveFocusByTab(page.document, options.shiftKey);
  } else if (
    key === "Enter" &&
    target.tagName === "TEXTAREA" &&
    !options.isComposing &&
    options.keyCode !== 229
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
  options: {
    shiftKey?: boolean;
    isComposing?: boolean;
    repeat?: boolean;
    keyCode?: number;
  } = {},
): Promise<{ defaultPrevented: boolean }> {
  const page = activePage();
  const document = page.document;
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
      shiftKey,
      isComposing,
      keyCode: options.keyCode,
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

/** Typing into whatever holds focus. */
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
  init: { clientX?: number; clientY?: number } = {},
): InstanceType<Page["window"]["PointerEvent"]> {
  return new page.window.PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    isPrimary: true,
    clientX: init.clientX ?? 40,
    clientY: init.clientY ?? 80,
  });
}

/**
 * A primary pointer goes down on `target`. A browser follows an uncancelled
 * `pointerdown` with `mousedown`, and an uncancelled `mousedown` with moving
 * focus to the nearest focusable ancestor of the target.
 */
export function pointerDown(
  target: Element,
  init: { clientX?: number; clientY?: number } = {},
): { focusMoved: boolean } {
  const page = activePage();
  const down = pointerEvent(page, "pointerdown", init);
  target.dispatchEvent(asDouble<Event>(down));
  if (down.defaultPrevented) return { focusMoved: false };
  const mouse = new page.window.MouseEvent("mousedown", {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 40,
    clientY: init.clientY ?? 80,
  });
  target.dispatchEvent(asDouble<Event>(mouse));
  if (mouse.defaultPrevented) return { focusMoved: false };
  const before = page.document.activeElement;
  const focusable = focusableAncestor(target);
  if (focusable) focusable.focus();
  else asDom<HTMLElement | null>(page.document.activeElement)?.blur?.();
  return { focusMoved: page.document.activeElement !== before };
}

export function pointerMove(
  target: Element,
  init: { clientX?: number; clientY?: number },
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

/** A complete click: press, release, and the activation that follows. */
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
