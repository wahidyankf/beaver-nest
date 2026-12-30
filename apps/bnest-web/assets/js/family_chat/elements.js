// The shipped `room.html.heex` template's DOM handles -- split out of
// `family_chat.js` purely to stay under this project's max-lines lint
// budget.

/**
 * Every element the shipped `room.html.heex` template renders together as
 * one static unit; `room` is the only field this module ever null-checks on
 * its own (`mountBrowser`'s "not this route" early return) -- every sibling
 * field is guaranteed present whenever `room` is, by construction of that
 * same template, so the rest are typed non-null rather than repeating the
 * same defensive check at every call site.
 * @typedef {object} FamilyChatElements
 * @property {HTMLElement | null} room
 * @property {HTMLElement} offlineBanner
 * @property {HTMLElement} history
 * @property {HTMLButtonElement} loadOlder
 * @property {HTMLElement} empty
 * @property {HTMLElement} list
 * @property {HTMLElement} scrollAnchor
 * @property {HTMLElement} newMessages
 * @property {HTMLElement} liveRegion
 * @property {HTMLFormElement} composer
 * @property {HTMLInputElement} input
 * @property {HTMLButtonElement} send
 * @property {HTMLElement} remediation
 * @property {HTMLElement} outboxStatus
 * @property {HTMLButtonElement} pushControl
 * @property {HTMLButtonElement} pushDisable
 * @property {HTMLElement} messageActions
 * @property {HTMLElement} replyStrip
 * @property {HTMLElement} replyStripName
 * @property {HTMLElement} replyStripPreview
 * @property {HTMLButtonElement} replyStripCancel
 * @property {HTMLInputElement} attachInput
 * @property {HTMLElement} attachmentPreviews
 * @property {HTMLElement} attachmentErrors
 */

/**
 * One handle of the room template, by its `data-role`. `room` is left as the
 * raw, possibly-null query result -- the one field every caller checks before
 * trusting the rest (see `FamilyChatElements`'s own doc comment). Every
 * sibling handle is typed as its real element: the same static template
 * renders it whenever it renders `room`, so asserting that here once is what
 * lets every call site skip repeating the null check the template rules out.
 * @template {Element} Handle - the element type the template renders for this role
 * @param {string} role
 * @returns {Handle}
 */
function templateElement(role) {
  const handle = document.querySelector(`[data-role="${role}"]`);
  const typed =
    /** @type {Handle} */
    (handle); // oxlint-disable-line typescript/no-unsafe-type-assertion -- the room template renders every handle whenever it renders the room; see FamilyChatElements
  return typed;
}

/**
 * The shell: header, history, and the surfaces that sit beside them.
 * Split from the composer's own handles only to stay inside this project's
 * max-lines-per-function budget; both halves come from the same template.
 * @returns {Omit<FamilyChatElements, "composer" | "input" | "send" | "remediation" | "outboxStatus" | "replyStrip" | "replyStripName" | "replyStripPreview" | "replyStripCancel" | "attachInput" | "attachmentPreviews" | "attachmentErrors">}
 */
function findShellElements() {
  return {
    empty: templateElement("family-chat-empty"),
    history: templateElement("family-chat-history"),
    list: templateElement("family-chat-message-list"),
    liveRegion: templateElement("family-chat-live-region"),
    loadOlder: templateElement("family-chat-load-older"),
    messageActions: templateElement("family-chat-message-actions"),
    newMessages: templateElement("family-chat-new-messages"),
    offlineBanner: templateElement("family-chat-offline-banner"),
    pushControl: templateElement("family-chat-push-control"),
    pushDisable: templateElement("family-chat-push-disable"),
    room: document.querySelector('[data-role="family-chat-room"]'),
    scrollAnchor: templateElement("family-chat-scroll-anchor"),
  };
}

/**
 * The composer form, including the reply strip that lives inside it.
 * @returns {Pick<FamilyChatElements, "composer" | "input" | "send" | "remediation" | "outboxStatus" | "replyStrip" | "replyStripName" | "replyStripPreview" | "replyStripCancel" | "attachInput" | "attachmentPreviews" | "attachmentErrors">}
 */
function findComposerElements() {
  return {
    attachInput: templateElement("attach-input"),
    attachmentErrors: templateElement("attachment-errors"),
    attachmentPreviews: templateElement("attachment-previews"),
    composer: templateElement("family-chat-composer"),
    input: templateElement("family-chat-message-input"),
    outboxStatus: templateElement("family-chat-outbox-status"),
    remediation: templateElement("family-chat-remediation"),
    replyStrip: templateElement("family-chat-reply-strip"),
    replyStripCancel: templateElement("family-chat-reply-strip-cancel"),
    replyStripName: templateElement("family-chat-reply-strip-name"),
    replyStripPreview: templateElement("family-chat-reply-strip-preview"),
    send: templateElement("family-chat-send"),
  };
}

/** @returns {FamilyChatElements} */
export function findElements() {
  return { ...findShellElements(), ...findComposerElements() };
}
