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
 * @param {string} role the value of data-role
 * @returns {Element | null}
 */
function byRole(root, role) {
  return root.querySelector(`[data-role='${role}']`);
}

/** @param {Document} document */
function menuIsOpen(document) {
  const menu = byRole(document, "attach-menu");
  return isElement(menu) && !menu.hidden;
}

/**
 * Opens or closes the menu and writes the Attach button's aria-expanded.
 * @param {Document} document
 * @param {boolean} open
 * @param {boolean} [focusFirstChoice] moves focus to the first choice when the menu opens
 */
function setMenu(document, open, focusFirstChoice = false) {
  const menu = byRole(document, "attach-menu");
  const toggle = byRole(document, "attach-toggle");
  if (!isElement(menu) || !isElement(toggle)) return;
  menu.hidden = !open;
  toggle.setAttribute("aria-expanded", String(open));
  if (open && focusFirstChoice) {
    const first = menu.querySelector("[role='menuitem']");
    if (isElement(first)) first.focus();
  }
}

/**
 * Opens the composer's photo input for one source. The camera choice sets the capture attribute the browser reads; the
 * library choice removes it. Focus goes back to the Attach button first, because the menu's focused choice is hidden
 * once the menu closes, and focus would otherwise fall to the page body.
 * @param {Document} document
 * @param {"library" | "camera"} source
 */
function chooseSource(document, source) {
  const input = byRole(document, "attach-input");
  const toggle = byRole(document, "attach-toggle");
  if (!isElement(input)) return;
  if (source === "camera") {
    input.setAttribute("capture", "environment");
  } else {
    input.removeAttribute("capture");
  }
  setMenu(document, false);
  if (isElement(toggle)) toggle.focus();
  input.click();
}

/**
 * @param {MouseEvent} event
 * @param {Document} document
 */
function handleClick(event, document) {
  const target = event.target;
  if (!isElement(target)) return;

  if (isElement(target.closest("[data-role='attach-toggle']"))) {
    setMenu(document, !menuIsOpen(document), true);
    return;
  }
  if (isElement(target.closest("[data-role='attach-library']"))) {
    chooseSource(document, "library");
    return;
  }
  if (isElement(target.closest("[data-role='attach-camera']"))) {
    chooseSource(document, "camera");
    return;
  }

  // A tap outside the open menu closes it. The tap still reaches its own target.
  if (
    menuIsOpen(document) &&
    !isElement(target.closest("[data-role='attach-menu']"))
  ) {
    setMenu(document, false);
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
    case "ArrowDown":
      return (index + 1) % count;
    case "ArrowUp":
      return (index - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/**
 * While the menu is open, Escape closes it (and returns focus to the Attach button when focus was in the menu), Tab
 * closes it, and the arrow, Home and End keys move between its choices.
 * @param {KeyboardEvent} event
 * @param {Document} document
 */
function handleKeydown(event, document) {
  if (!menuIsOpen(document)) return;
  const target = event.target;
  const menu = byRole(document, "attach-menu");
  const toggle = byRole(document, "attach-toggle");
  if (!isElement(menu) || !isElement(toggle)) return;
  const inMenu = isElement(target) && menu.contains(target);

  if (event.key === "Tab") {
    // Not prevented: the browser moves focus on from the menu's position.
    setMenu(document, false);
    return;
  }

  if (event.key === "Escape") {
    event.preventDefault();
    setMenu(document, false);
    if (inMenu) toggle.focus();
    return;
  }

  if (!inMenu) return;
  const choices = [...menu.querySelectorAll("[role='menuitem']")];
  const index = choices.indexOf(target);
  const next = choiceAfterKey(event.key, index, choices.length);
  if (index < 0 || next === null) return;
  event.preventDefault();
  const choice = choices[next];
  if (isElement(choice)) choice.focus();
}

/**
 * Installs the Attach menu on a document. Safe to call once per page load.
 * @param {Document} document
 */
export function installChatAttach(document) {
  document.addEventListener("click", (event) => handleClick(event, document));
  document.addEventListener("keydown", (event) =>
    handleKeydown(event, document),
  );
}

/**
 * LiveView LiveSocket `dom.onBeforeElUpdated` hook: carries an open menu and the Attach button's aria-expanded from the
 * element LiveView replaces to the new one, so a server patch does not close the menu. Returns nothing, so the patch
 * continues.
 * @param {Element} from
 * @param {Element} to
 */
export function keepAttachState(from, to) {
  if (!isElement(from) || !isElement(to)) return;
  const role = from.dataset["role"];
  if (role === "attach-menu") {
    to.hidden = from.hidden;
  } else if (role === "attach-toggle") {
    const expanded = from.getAttribute("aria-expanded");
    if (expanded !== null) to.setAttribute("aria-expanded", expanded);
  }
}
