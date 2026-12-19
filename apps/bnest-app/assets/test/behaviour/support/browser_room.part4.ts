import { asDom, asDouble } from "../../support/boundary";
import type { Window } from "happy-dom";
import {
  declaredRowHeights,
  declaredScrollRegions,
} from "./browser_room.part1";
import type { Page, ScrollRegionState } from "./browser_room.part1";
import {
  HISTORY_HEIGHT_PX,
  HISTORY_TOP_PX,
  LOAD_OLDER_HEIGHT_PX,
  ROW_HEIGHT_PX,
  whenActive,
} from "./browser_room.part3";

/** Centring takes half of a row and half of the history. */
const HALF = 2;

/**
 * The height the layout gives a message with this text: the declared height of its marker, else the ordinary row.
 * @param {string} text - The message text.
 * @returns {number} The row height in pixels.
 */
export function heightOfText(text: string): number {
  for (const [marker, height] of declaredRowHeights) {
    if (text.includes(marker)) {
      return height;
    }
  }
  return ROW_HEIGHT_PX;
}

export function heightOfRow(row: Element): number {
  return heightOfText(row.textContent);
}

export interface Layout {
  page: Page;
  history: HTMLElement;
  list: HTMLElement;
  scrollTop: number;
  scrollEventQueued: boolean;
}

export const layouts = new WeakMap<object, Layout>();

const patchedPrototypes = new WeakSet<object>();

export function rowOf(layout: Layout, element: Element): Element | null {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (node.parentElement === layout.list) {
      return node;
    }
  }
  return null;
}

export function scrollHeightOf(layout: Layout): number {
  return (
    LOAD_OLDER_HEIGHT_PX +
    [...layout.list.children].reduce((sum, row) => sum + heightOfRow(row), 0)
  );
}

/**
 * A row's top edge inside the scrollable content, before scrolling.
 * @param {Layout} layout - The history's layout.
 * @param {Element} row - The row to measure.
 * @returns {number} The offset in pixels.
 */
function rowOffset(layout: Layout, row: Element): number {
  let offset = LOAD_OLDER_HEIGHT_PX;
  for (const child of layout.list.children) {
    if (child === row) {
      break;
    }
    offset += heightOfRow(child);
  }
  return offset;
}

function rect(
  top: number,
  height: number,
  width: number,
): {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
  x: number;
  y: number;
  toJSON: () => { top: number; height: number; width: number };
} {
  return {
    bottom: top + height,
    height,
    left: 0,
    right: width,
    toJSON: () => ({ height, top, width }),
    top,
    width,
    x: 0,
    y: top,
  };
}

function layoutRect(
  layout: Layout,
  element: Element,
): {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
  x: number;
  y: number;
  toJSON: () => { top: number; height: number; width: number };
} | null {
  const { width } = layout.page.device.viewport;
  if (element === layout.history) {
    return rect(HISTORY_TOP_PX, HISTORY_HEIGHT_PX, width);
  }
  const row = rowOf(layout, element);
  if (!row) {
    return null;
  }
  return rect(
    HISTORY_TOP_PX + rowOffset(layout, row) - layout.scrollTop,
    heightOfRow(row),
    width,
  );
}

export function setScrollTop(layout: Layout, value: number): void {
  const max = Math.max(0, scrollHeightOf(layout) - HISTORY_HEIGHT_PX);
  const next = Math.min(Math.max(0, value || 0), max);
  if (next === layout.scrollTop) {
    return;
  }
  layout.scrollTop = next;
  // A browser reports a scroll position change on a later task, never
  // within the script that made it.
  if (layout.scrollEventQueued) {
    return;
  }
  layout.scrollEventQueued = true;
  setTimeout(() => {
    layout.scrollEventQueued = false;
    whenActive(layout.page, () => {
      layout.history.dispatchEvent(
        asDouble<Event>(new layout.page.window.Event("scroll")),
      );
    });
  }, 0);
}

// Scrolls the history so the row sits where the browser would place it for the given block.
function scrollIntoView(
  this: HTMLElement,
  options?: Readonly<{ block?: string }>,
): void {
  const layout = layouts.get(this.ownerDocument);
  if (!layout) {
    return;
  }
  const row = rowOf(layout, this);
  if (!row) {
    return;
  }
  layout.page.scrolledTo.push(
    asDom<HTMLElement>(row).dataset["messageId"] ?? "",
  );
  const offset = rowOffset(layout, row);
  const height = heightOfRow(row);
  const block = options?.block ?? "start";
  let target = offset;
  if (block === "center") {
    target = offset + height / HALF - HISTORY_HEIGHT_PX / HALF;
  } else if (block === "end") {
    target = offset + height - HISTORY_HEIGHT_PX;
  }
  setScrollTop(layout, target);
}

export function patchLayoutPrototype(win: Window): void {
  const { prototype } = asDouble<{
    HTMLElement: { prototype: Record<string, unknown> };
  }>(win).HTMLElement;
  if (patchedPrototypes.has(prototype)) {
    return;
  }
  patchedPrototypes.add(prototype);
  const original = asDouble<(this: Element) => unknown>(
    prototype["getBoundingClientRect"],
  );
  prototype["getBoundingClientRect"] = function getBoundingClientRect(
    this: Element,
  ) {
    const layout = layouts.get(this.ownerDocument);
    return (layout && layoutRect(layout, this)) ?? original.call(this);
  };
  prototype["scrollIntoView"] = scrollIntoView;
}

export const patchedScrollPrototypes = new WeakSet<object>();

const SCROLL_BOX_PX = 300;

const SCROLL_CONTENT_PX = 1000;

export function declareScrollRegion(
  selector: string,
  state: ScrollRegionState,
): void {
  declaredScrollRegions.set(selector, state);
}

export function declaredSizeOf(
  element: Element,
  measure: string,
): number | undefined {
  for (const [selector, state] of declaredScrollRegions) {
    if (!element.matches(selector)) {
      continue;
    }
    if (state === "fits") {
      return SCROLL_BOX_PX;
    }
    return measure.startsWith("scroll") ? SCROLL_CONTENT_PX : SCROLL_BOX_PX;
  }
  return undefined;
}
