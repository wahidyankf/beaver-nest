import { asDouble } from "../../support/boundary";
import type { Window } from "happy-dom";
import {
  declaredSizeOf,
  heightOfRow,
  layouts,
  patchLayoutPrototype,
  patchedScrollPrototypes,
  rowOf,
  scrollHeightOf,
  setScrollTop,
} from "./browser_room.part4";
import type { Layout } from "./browser_room.part4";
import type { Page } from "./browser_room.part1";
import {
  HISTORY_HEIGHT_PX,
  HISTORY_TOP_PX,
  ROW_HEIGHT_PX,
} from "./browser_room.part3";

/**
 * The getter a measure resolves to from this prototype, walking up the chain. happy-dom defines these measures on
 * HTMLElement as well as Element, so a patch on Element alone is shadowed for every HTML element (a table, a code block).
 * @param {object} prototype - The prototype to start from.
 * @param {string} measure - The measure's property name.
 * @returns {((this: Element) => number) | undefined} The getter, or undefined.
 */
function inheritedGetter(
  prototype: object,
  measure: string,
): ((this: Element) => number) | undefined {
  for (
    let node: object | null = prototype;
    node;
    node = asDouble<object | null>(Object.getPrototypeOf(node))
  ) {
    const descriptor = Object.getOwnPropertyDescriptor(node, measure);
    if (descriptor?.get) {
      // oxlint-disable-next-line typescript/unbound-method -- the getter is returned unbound; the caller binds it to each element it measures
      return asDouble<(this: Element) => number>(descriptor.get);
    }
  }
  return undefined;
}

function patchScrollPrototype(win: Window): void {
  const { Element, HTMLElement } = asDouble<{
    Element: { prototype: object };
    HTMLElement: { prototype: object };
  }>(win);
  for (const prototype of [Element.prototype, HTMLElement.prototype]) {
    if (patchedScrollPrototypes.has(prototype)) {
      continue;
    }
    patchedScrollPrototypes.add(prototype);
    for (const measure of [
      "scrollWidth",
      "scrollHeight",
      "clientWidth",
      "clientHeight",
    ]) {
      const original = inheritedGetter(prototype, measure);
      Object.defineProperty(prototype, measure, {
        configurable: true,
        get(this: Element) {
          const declared = declaredSizeOf(this, measure);
          if (declared !== undefined) {
            return declared;
          }
          return original?.call(this) ?? 0;
        },
      });
    }
  }
}

export function installLayout(page: Page): void {
  const { document } = page;
  const history = document.querySelector<HTMLElement>(
    '[data-role="family-chat-history"]',
  );
  const list = document.querySelector<HTMLElement>(
    '[data-role="family-chat-message-list"]',
  );
  if (!history || !list) {
    return;
  }
  const layout: Layout = {
    history,
    list,
    page,
    scrollEventQueued: false,
    scrollTop: 0,
  };
  layouts.set(document, layout);
  patchLayoutPrototype(page.window);
  patchScrollPrototype(page.window);
  Object.defineProperty(history, "scrollTop", {
    configurable: true,
    get: () => layout.scrollTop,
    set: (value: number): void => {
      setScrollTop(layout, value);
    },
  });
  Object.defineProperty(history, "scrollHeight", {
    configurable: true,
    get: () => scrollHeightOf(layout),
  });
  Object.defineProperty(history, "clientHeight", {
    configurable: true,
    get: () => HISTORY_HEIGHT_PX,
  });
}

/**
 * Where a rendered row sits, relative to the top of the history viewport.
 * @param {Element} element - The row to measure.
 * @returns {number} The offset in pixels.
 */
export function offsetInHistory(element: Element): number {
  const layout = layouts.get(element.ownerDocument);
  if (!layout) {
    throw new Error("this page has no history layout");
  }
  return element.getBoundingClientRect().top - HISTORY_TOP_PX;
}

/**
 * Whether the whole row is inside the history viewport.
 * @param {Element} element - The row to check.
 * @returns {boolean} Whether it is fully in view.
 */
export function isInView(element: Element): boolean {
  const offset = offsetInHistory(element);
  const layout = layouts.get(element.ownerDocument);
  const row = layout ? rowOf(layout, element) : null;
  const height = row ? heightOfRow(row) : ROW_HEIGHT_PX;
  return offset >= 0 && offset + height <= HISTORY_HEIGHT_PX;
}

/**
 * What a member scrolling the history with a finger or wheel does.
 * @param {Page} page - The page to scroll.
 * @param {number} scrollTop - The new scroll position.
 */
export function scrollHistoryTo(page: Page, scrollTop: number): void {
  const layout = layouts.get(page.document);
  if (!layout) {
    throw new Error("this page has no history layout");
  }
  setScrollTop(layout, scrollTop);
}

// --- Templates ---------------------------------------------------------------
export function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
}

/**
 * Replaces each HEEx expression with what the controller renders for it,
 * and refuses to render if the template holds one this list does not know:
 * a harness that silently left `{@...}` in the markup would test a page no
 * visitor ever sees.
 * @param {string} template - The HEEx template.
 * @param {readonly [string, string][]} substitutions - Each expression and what renders for it.
 * @param {string} name - The template's name for failure messages.
 * @returns {string} The rendered HTML.
 */
export function renderHeex(
  template: string,
  substitutions: readonly (readonly [string, string])[],
  name: string,
): string {
  let html = template;
  for (const [expression, value] of substitutions) {
    if (!html.includes(expression)) {
      throw new Error(`${name} no longer contains ${expression}`);
    }
    html = html.replaceAll(expression, value);
  }
  const withoutComments = html.replaceAll(/<!--[\s\S]*?-->/gu, "");
  const leftover = /\{[^}]*\}|<\.|<%|<Layouts/u.exec(withoutComments);
  if (leftover) {
    throw new Error(
      `${name} holds ${leftover[0]}, which the harness cannot render`,
    );
  }
  return html;
}

/**
 * What `ChatComponents.composer/1` renders for the family chat call in
 * `room.html.heex`, expanded by hand because this harness renders HEEx by
 * substitution. The Elixir component tests keep the two in step: they assert
 * the same roles, ids, and disabled start state this markup carries.
 */
export const FAMILY_COMPOSER_HTML = `
  <form id="family-chat-composer-form" class="family-chat-composer" data-attach="true" data-composer="true" data-role="family-chat-composer">
    <div data-role="attach-row">
      <ul data-role="attachment-previews" hidden></ul>
      <div data-role="attachment-errors" hidden></div>
      <button type="button" data-role="attach-toggle" aria-haspopup="menu" aria-expanded="false" aria-controls="family-chat-attach-menu">Attach</button>
      <div id="family-chat-attach-menu" data-role="attach-menu" role="menu" hidden>
        <button type="button" role="menuitem" data-role="attach-library">Photo library</button>
        <button type="button" role="menuitem" data-role="attach-camera">Camera</button>
      </div>
      <input type="file" id="family-chat-attach-input" name="photo" accept="image/png,image/jpeg,image/gif,image/webp" multiple data-role="attach-input" hidden />
    </div>
    <div class="family-chat-reply-strip" data-role="family-chat-reply-strip" hidden>
      <span class="family-chat-reply-strip-name" data-role="family-chat-reply-strip-name"></span>
      <span class="family-chat-reply-strip-preview" data-role="family-chat-reply-strip-preview"></span>
      <button type="button" class="family-chat-reply-strip-cancel" data-role="family-chat-reply-strip-cancel">Cancel reply</button>
    </div>
    <label for="family-chat-message-input">Message the family</label>
    <textarea id="family-chat-message-input" class="family-chat-message-input" name="body" rows="1" data-role="family-chat-message-input" data-has-attachments="false" placeholder="Write a message" enterkeyhint="enter" aria-describedby="family-chat-composer-hint" disabled></textarea>
    <button type="submit" class="composer-send family-chat-send" data-role="family-chat-send" disabled>Send</button>
    <p id="family-chat-composer-hint" class="composer-hint family-chat-composer-hint" data-role="family-chat-composer-hint">
      <span class="hint-keyboard">Enter to send, Shift+Enter for a new line</span>
      <span class="hint-touch">Shift+Enter to send</span>
    </p>
    <p class="family-chat-remediation" role="alert" data-role="family-chat-remediation" hidden></p>
    <p class="family-chat-outbox-status" data-role="family-chat-outbox-status"></p>
  </form>`;
