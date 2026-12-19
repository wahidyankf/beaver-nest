import { asDom, asDouble } from "../../support/boundary";
import type { Device, Page } from "./browser_room.part1";
import { requireWorld, whenActive } from "./browser_room.part3";
import { wantsConnection } from "./browser_room.part8";

/**
 * Phoenix's reconnect timer firing for every dropped socket on the page.
 * @param {Page} page - The page whose sockets reconnect.
 */
export function reconnectSockets(page: Page): void {
  for (const socket of page.sockets) {
    if (wantsConnection.has(socket) && !socket.record.open) {
      socket.connect();
    }
  }
}

/**
 * The server side of every socket on the page goes away, silently.
 * @param {Page} page - The page whose sockets drop.
 */
export function dropSockets(page: Page): void {
  for (const socket of page.sockets) {
    socket.sever();
  }
}

// --- The network -------------------------------------------------------------
/**
 * The device loses (or regains) its network. The browser says so, every
 * socket on it drops without a close frame, and on the way back phoenix's
 * own reconnect opens each one again.
 * @param {Device} clientDevice - The device whose network changes.
 * @param {boolean} online - Whether the device is online afterwards.
 */
export function setDeviceOnline(clientDevice: Device, online: boolean): void {
  const current = requireWorld();
  clientDevice.online = online;
  for (const page of current.pages) {
    if (page.closed || page.device !== clientDevice) {
      continue;
    }
    whenActive(page, () => {
      page.window.dispatchEvent(
        new page.window.Event(online ? "online" : "offline"),
      );
    });
    if (online) {
      whenActive(page, () => {
        reconnectSockets(page);
      });
    } else {
      dropSockets(page);
    }
  }
}

/**
 * The tab is backgrounded or foregrounded.
 * @param {Page} page - The page whose tab changes.
 * @param {"visible" | "hidden"} visibility - The tab's new visibility.
 */
export function setVisibility(
  page: Page,
  visibility: "visible" | "hidden",
): void {
  page.visibility = visibility;
  whenActive(page, () => {
    page.document.dispatchEvent(
      asDouble<Event>(new page.window.Event("visibilitychange")),
    );
  });
}

// --- Input ---------------------------------------------------------------------
// `summary` is a tab stop in every browser (the "Diagram source" disclosure), so the simulated order includes it.
const FOCUSABLE =
  "a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]";

export function isDisabled(element: Element): boolean {
  return asDom<HTMLButtonElement>(element).disabled;
}

/**
 * The element's computed style as of now. happy-dom caches computed styles
 * until the DOM mutates, and a focus change is not a mutation, so a style
 * read before Tab would otherwise be returned after it -- without the
 * `:focus-visible` ring. Touching an attribute nothing in the room reads
 * clears that cache.
 * @param {Element} element - The element to read.
 * @returns {CSSStyleDeclaration} Its current computed style.
 */
export function computedStyleOf(element: Element): CSSStyleDeclaration {
  asDom<HTMLElement>(element).dataset["harnessRestyle"] = "";
  delete asDom<HTMLElement>(element).dataset["harnessRestyle"];
  const win = element.ownerDocument.defaultView;
  if (!win) {
    throw new Error("the element is not in a page");
  }
  return win.getComputedStyle(element);
}

/**
 * Whether a browser would render the element at all.
 * @param {Element} element - The element to check.
 * @returns {boolean} Whether it would be rendered.
 */
export function isRendered(element: Element): boolean {
  const win = element.ownerDocument.defaultView;
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (asDom<HTMLElement>(node).hidden === true) {
      return false;
    }
    const style = win?.getComputedStyle(node);
    if (style?.display === "none" || style?.visibility === "hidden") {
      return false;
    }
  }
  return true;
}

export function focusableAncestor(element: Element | null): HTMLElement | null {
  for (let node = element; node; node = node.parentElement) {
    if (node.matches(FOCUSABLE) && !isDisabled(node)) {
      return asDom<HTMLElement>(node);
    }
  }
  return null;
}

/**
 * The sequential focus navigation order a browser computes for Tab.
 * @param {Document} document - The page's document.
 * @returns {HTMLElement[]} The focusable elements in Tab order.
 */
export function tabOrder(document: Document): HTMLElement[] {
  const candidates = [
    ...document.querySelectorAll<HTMLElement>(FOCUSABLE),
  ].filter(
    (element) =>
      element.tabIndex >= 0 && !isDisabled(element) && isRendered(element),
  );
  const positive = candidates
    .filter((element) => element.tabIndex > 0)
    .toSorted((a, b) => a.tabIndex - b.tabIndex);
  return [
    ...positive,
    ...candidates.filter((element) => element.tabIndex === 0),
  ];
}

// `Node.DOCUMENT_POSITION_FOLLOWING`: the flag `compareDocumentPosition` sets for a node after the reference node.
const DOCUMENT_POSITION_FOLLOWING = 4;
// The position flags are powers of two, so a flag is set when its quotient is odd.
const FLAG_BASE = 2;

/**
 * Whether `element` comes after `reference` in document order.
 * @param {Node} reference - The node the order is read from.
 * @param {Node} element - The node that may come after it.
 * @returns {boolean} Whether `element` follows `reference`.
 */
function follows(reference: Node, element: Node): boolean {
  const position = reference.compareDocumentPosition(element);
  return Math.floor(position / DOCUMENT_POSITION_FOLLOWING) % FLAG_BASE === 1;
}

export function moveFocusByTab(document: Document, backwards: boolean): void {
  const order = tabOrder(document);
  if (order.length === 0) {
    return;
  }
  const active = document.activeElement;
  let index = order.indexOf(asDom<HTMLElement>(active));
  if (index === -1 && active && active !== document.body) {
    // Focus sits on something Tab would skip (a roving item that is not
    // the stop, say): continue from where it is in the document.
    const following = order.findIndex((element) => follows(active, element));
    const resumeAt = following === -1 ? order.length : following;
    index = backwards ? resumeAt : resumeAt - 1;
  }
  const next = backwards
    ? order[(index <= 0 ? order.length : index) - 1]
    : order[(index + 1) % order.length];
  next?.focus();
}

export function keyboardEvent(
  page: Page,
  type: string,
  key: string,
  shiftKey: boolean,
  isComposing = false,
  repeat = false,
  keyCode?: number,
): InstanceType<Page["window"]["KeyboardEvent"]> {
  const event = new page.window.KeyboardEvent(type, {
    bubbles: true,
    cancelable: true,
    isComposing,
    key,
    repeat,
    shiftKey,
  });
  // The key rule reads `repeat` and the legacy `keyCode` (229 is Safari's composition Enter). The page's event class
  // may not read them from the init dictionary, so they are set on the event itself.
  Object.defineProperty(event, "repeat", { value: repeat });
  if (keyCode !== undefined) {
    Object.defineProperty(event, "keyCode", { value: keyCode });
  }
  return event;
}
