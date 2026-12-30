// Activating a quote card: getting the reader to the message it answers.
//
// The decision (already rendered, load older, or refuse) belongs to
// `jump_to_message.js`; this file is only the browser half -- scrolling,
// the highlight, and moving the roving stop so a reader without sight lands
// *on* the message rather than merely scrolling past it.

/** @typedef {import("./mount_browser.js").MountableRoom} MountableRoom */
/** @typedef {import("./elements.js").FamilyChatElements} FamilyChatElements */

const QUOTE_SELECTOR = '[data-role="family-chat-message-quote"]';

/**
 * How long the target stays marked. The CSS decides whether that is a fade
 * or a held outline -- `prefers-reduced-motion` is a media query, and only a
 * browser resolves it.
 */
const HIGHLIGHT_MS = 2000;

/**
 * @param {FamilyChatElements} elements
 * @param {string} messageId
 * @returns {HTMLElement | null}
 */
function landOn(elements, messageId) {
  const target = elements.list.querySelector(
    `[data-role="family-chat-message"][data-message-id="${CSS.escape(messageId)}"]`,
  );
  if (!(target instanceof HTMLElement)) {
    return null;
  }

  target.scrollIntoView({ behavior: "auto", block: "center" });
  target.dataset["jumpHighlight"] = "on";
  globalThis.setTimeout(() => {
    delete target.dataset["jumpHighlight"];
  }, HIGHLIGHT_MS);
  return target;
}

/**
 * A refusal has to reach both readers. The live region is 1x1 and clipped,
 * so it speaks to assistive technology only; the remediation paragraph is
 * the one a member actually sees. Announcing to the first alone leaves a
 * sighted member watching five pages load and then nothing happen, which
 * reads as a broken control -- the very thing the refusal exists to avoid.
 * @param {FamilyChatElements} elements
 * @param {string} message - empty clears both.
 */
function stateRefusal(elements, message) {
  elements.liveRegion.textContent = message;
  elements.remediation.textContent = message;
  elements.remediation.hidden = message === "";
}

/**
 * @param {MountableRoom} room
 * @param {FamilyChatElements} elements
 * @param {string} messageId
 */
async function activateQuote(room, elements, messageId) {
  // A previous refusal must not outlive the jump that succeeds after it.
  stateRefusal(elements, "");
  const result = await room.history.jumpToMessage(messageId);
  if (!result.found) {
    stateRefusal(elements, result.remediation ?? "");
    return;
  }

  const target = landOn(elements, messageId);
  if (!target) {
    return;
  }
  // The roving stop moves with the reader, so Tab still enters the history
  // once and lands where they actually are.
  room.store.rovingMoveTo(messageId);
  target.focus({ preventScroll: true });
}

/**
 * @param {MountableRoom} room
 * @param {FamilyChatElements} elements
 */
export function wireQuoteJump(room, elements) {
  elements.list.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }
    const quote = event.target.closest(QUOTE_SELECTOR);
    const messageId =
      quote instanceof HTMLElement
        ? quote.dataset["targetMessageId"]
        : undefined;
    if (!messageId) {
      return;
    }
    void activateQuote(room, elements, messageId);
  });
}
