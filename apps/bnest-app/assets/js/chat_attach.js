// The Attach menu of the Codex composer. The Attach button opens a small menu with "Photo library" and "Camera". Both
// choices click the composer's one file input: the camera choice sets capture="environment" on it first, and the library
// choice removes capture, so the browser opens the camera or the photo library. LiveView reads the input's change
// (chat_live.ex), so this module never sends a photo itself.
//
// Keyboard: ArrowDown and ArrowUp move between the choices and wrap, Home and End go to the first and last choice.
// Choosing a source (Enter or Space on a focused choice, which the browser sends as a click) returns focus to the Attach
// button. Tab closes the menu and leaves the browser to move focus on from where it was.
//
// Like chat_controls.js, the listeners are delegated on the document, so they keep working after LiveView patches the
// page. keepAttachState carries an open menu across a patch (the LiveSocket dom.onBeforeElUpdated hook in app.js).

import { isElement } from "./conversation_drawer.js";

/**
 * @param {ParentNode} root
 * @param {string} role - the value of data-role
 * @returns {Element | null}
 */
function byRole(root, role) {
  return root.querySelector(`[data-role='${role}']`);
}

/**
 * @param {ParentNode} root
 * @returns {boolean}
 */
function menuIsOpen(root) {
  const menu = byRole(root, "attach-menu");
  return isElement(menu) && !menu.hidden;
}

/**
 * The root a press belongs to: its composer form when it has one, else the
 * document. Both rooms install this hook (the Codex page on the document,
 * Family Chat on its form), and the handled flag below keeps a press that
 * bubbles through both installs from toggling the menu twice.
 * @param {EventTarget | null} target
 * @param {Document} document
 * @returns {ParentNode}
 */
function rootOf(target, document) {
  if (isElement(target)) {
    const form = target.closest("form");
    if (form) {
      return form;
    }
  }
  return document;
}

/** @type {WeakSet<Event>} */
const handledPresses = new WeakSet();

/**
 * Opens or closes the menu and writes the Attach button's aria-expanded.
 * @param {ParentNode} root
 * @param {boolean} open
 * @param {boolean} [focusFirstChoice] - moves focus to the first choice when the menu opens
 */
function setMenu(root, open, focusFirstChoice = false) {
  const menu = byRole(root, "attach-menu");
  const toggle = byRole(root, "attach-toggle");
  if (!isElement(menu) || !isElement(toggle)) {
    return;
  }
  menu.hidden = !open;
  toggle.setAttribute("aria-expanded", String(open));
  if (open && focusFirstChoice) {
    const first = menu.querySelector("[role='menuitem']");
    if (isElement(first)) {
      first.focus();
    }
  }
}

/**
 * Opens the composer's photo input for one source. The camera choice sets the capture attribute the browser reads; the
 * library choice removes it. Focus goes back to the Attach button first, because the menu's focused choice is hidden
 * once the menu closes, and focus would otherwise fall to the page body.
 * @param {ParentNode} root
 * @param {"library" | "camera"} source
 */
function chooseSource(root, source) {
  const input = byRole(root, "attach-input");
  const toggle = byRole(root, "attach-toggle");
  if (!isElement(input)) {
    return;
  }
  if (source === "camera") {
    input.setAttribute("capture", "environment");
  } else {
    input.removeAttribute("capture");
  }
  setMenu(root, false);
  if (isElement(toggle)) {
    toggle.focus();
  }
  input.click();
}

/**
 * @param {Event} event
 * @param {Document} document
 */
function handleClick(event, document) {
  if (handledPresses.has(event)) {
    return;
  }
  handledPresses.add(event);
  const { target } = event;
  if (!isElement(target)) {
    return;
  }
  const root = rootOf(target, document);

  if (isElement(target.closest("[data-role='attach-toggle']"))) {
    setMenu(root, !menuIsOpen(root), true);
    return;
  }
  if (isElement(target.closest("[data-role='attach-library']"))) {
    chooseSource(root, "library");
    return;
  }
  if (isElement(target.closest("[data-role='attach-camera']"))) {
    chooseSource(root, "camera");
    return;
  }

  // A tap outside the open menu closes it. The tap still reaches its own target.
  if (
    menuIsOpen(root) &&
    !isElement(target.closest("[data-role='attach-menu']"))
  ) {
    setMenu(root, false);
  }
}

/**
 * The index the arrow, Home or End key moves the focus to, from the choice at `index` of `count` choices, or null for
 * any other key. ArrowDown and ArrowUp wrap at the ends of the menu.
 * @param {string} key
 * @param {number} index
 * @param {number} count
 * @returns {number | null}
 */
function choiceAfterKey(key, index, count) {
  switch (key) {
    case "ArrowDown": {
      return (index + 1) % count;
    }
    case "ArrowUp": {
      return (index - 1 + count) % count;
    }
    case "Home": {
      return 0;
    }
    case "End": {
      return count - 1;
    }
    default: {
      return null;
    }
  }
}

/**
 * While the menu is open, Escape closes it (and returns focus to the Attach button when focus was in the menu), Tab
 * closes it, and the arrow, Home and End keys move between its choices.
 * @param {Event} event
 * @param {Document} document
 */
function handleKeydown(event, document) {
  if (handledPresses.has(event)) {
    return;
  }
  const { target } = event;
  const root = rootOf(target, document);
  if (!menuIsOpen(root)) {
    return;
  }
  handledPresses.add(event);
  const menu = byRole(root, "attach-menu");
  const toggle = byRole(root, "attach-toggle");
  if (!isElement(menu) || !isElement(toggle)) {
    return;
  }
  const inMenu = isElement(target) && menu.contains(target);

  const key = "key" in event && typeof event.key === "string" ? event.key : "";

  if (key === "Tab") {
    // Not prevented: the browser moves focus on from the menu's position.
    setMenu(root, false);
    return;
  }

  if (key === "Escape") {
    event.preventDefault();
    setMenu(root, false);
    if (inMenu) {
      toggle.focus();
    }
    return;
  }

  if (!inMenu) {
    return;
  }
  const choices = [...menu.querySelectorAll("[role='menuitem']")];
  const index = choices.indexOf(target);
  const next = choiceAfterKey(key, index, choices.length);
  if (index === -1 || next === null) {
    return;
  }
  event.preventDefault();
  const choice = choices[next];
  if (isElement(choice)) {
    choice.focus();
  }
}

/**
 * Installs the Attach menu on a root: the document (the Codex page) or one
 * composer form (Family Chat). A press bubbling through both installs is
 * handled once, by the innermost root.
 * @param {Document | HTMLElement} root
 */
export function installChatAttach(root) {
  const document = "documentElement" in root ? root : root.ownerDocument;

  root.addEventListener("click", (event) => handleClick(event, document));
  root.addEventListener("keydown", (event) => handleKeydown(event, document));
}

/**
 * LiveView LiveSocket `dom.onBeforeElUpdated` hook: carries an open menu, the Attach button's aria-expanded, and the
 * photo input's capture source from the element LiveView replaces to the new one, so a server patch does not close the
 * menu or forget the camera choice. Returns nothing, so the patch continues.
 * @param {Element} from
 * @param {Element} to
 */
export function keepAttachState(from, to) {
  if (!isElement(from) || !isElement(to)) {
    return;
  }
  const { role } = from.dataset;
  if (role === "attach-menu") {
    to.hidden = from.hidden;
  } else if (role === "attach-toggle") {
    const expanded = from.getAttribute("aria-expanded");
    if (expanded !== null) {
      to.setAttribute("aria-expanded", expanded);
    }
  } else if (role === "attach-input") {
    // The server markup never carries capture, so a patch would drop the
    // camera choice's attribute; carry whichever source was chosen across.
    const capture = from.getAttribute("capture");
    if (capture === null) {
      to.removeAttribute("capture");
    } else {
      to.setAttribute("capture", capture);
    }
  }
}

// The pending photo draft itself lives in chat_attach_draft.js; re-exported
// here so attach consumers keep one import site.
export {
  ATTACH_MAX_BYTES,
  ATTACH_MAX_COUNT,
  ATTACH_REFUSAL_MESSAGES,
  createAttachDraft,
} from "./chat_attach_draft.js";
