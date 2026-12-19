// The Family Chat composer's photo draft wiring: picking files starts their
// uploads through the shared draft (`chat_attach_draft.js`), previews render
// into the shared composer's preview list, refusals into its error box, and
// the draft mirrors into the composer so a submit sees the ids and blobs the
// member picked. Split from `mount_browser_composer.js` to stay inside the
// project's max-lines budget.

import { createAttachDraft } from "../chat_attach_draft.js";

/**
 * @typedef {import("./mount_browser.js").MountableRoom} MountableRoom
 * @typedef {import("./elements.js").FamilyChatElements} FamilyChatElements
 * @typedef {import("../chat_attach_draft.js").AttachDraftItem} AttachDraftItem
 */

/** @type {WeakMap<MountableRoom, ReturnType<typeof createAttachDraft>>} */
const drafts = new WeakMap();

/** @type {{room: MountableRoom, elements: FamilyChatElements, refusals: string[]} | null} */
let wiring = null;

/**
 * @param {string} message
 * @returns {HTMLDivElement}
 */
function refusalNotice(message) {
  const notice = document.createElement("div");
  notice.className = "inline-notice";
  notice.dataset["role"] = "attachment-error-item";
  const text = document.createElement("p");
  text.className = "inline-notice-text";
  text.dataset["role"] = "attachment-error";
  text.setAttribute("role", "alert");
  text.textContent = message;
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.className = "inline-notice-dismiss";
  dismiss.dataset["role"] = "attachment-dismiss";
  dismiss.dataset["message"] = message;
  dismiss.setAttribute("aria-label", "Dismiss message");
  const cross = document.createElement("span");
  cross.setAttribute("aria-hidden", "true");
  cross.textContent = "×";
  dismiss.append(cross);
  notice.append(text, dismiss);
  return notice;
}

function renderRefusals() {
  if (!wiring) {
    return;
  }
  const box = wiring.elements.attachmentErrors;
  box.replaceChildren();
  box.hidden = wiring.refusals.length === 0;
  for (const message of wiring.refusals) {
    box.append(refusalNotice(message));
  }
}

/**
 * @param {AttachDraftItem} item
 * @param {number} position - one-based place in the draft
 * @param {number} total - photos in the draft
 * @returns {HTMLLIElement}
 */
function previewEntry(item, position, total) {
  const entry = document.createElement("li");
  entry.dataset["role"] = "attachment-preview";
  entry.dataset["key"] = item.key;

  const image = document.createElement("img");
  image.dataset["role"] = "attachment-image";
  image.src = item.previewUrl;
  image.alt = "Photo to send";
  image.width = 64;
  image.height = 64;
  entry.append(image);

  if (item.status === "failed") {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.dataset["role"] = "attachment-retry";
    retry.dataset["key"] = item.key;
    retry.textContent = "Retry photo";
    entry.append(retry);
  }

  const remove = document.createElement("button");
  remove.type = "button";
  remove.dataset["role"] = "attachment-remove";
  remove.dataset["key"] = item.key;
  remove.setAttribute("aria-label", `Remove photo ${position} of ${total}`);
  const cross = document.createElement("span");
  cross.setAttribute("aria-hidden", "true");
  cross.textContent = "×";
  remove.append(cross);
  entry.append(remove);
  return entry;
}

/**
 * Draws the draft's previews and mirrors the draft into the composer. Each
 * thumbnail is a fixed box (the stylesheet's), so a photo still uploading
 * costs no layout shift when it lands.
 * @param {MountableRoom} room
 */
function renderDraft(room) {
  if (!wiring || wiring.room !== room) {
    return;
  }
  const { elements } = wiring;
  const draft = drafts.get(room);
  if (!draft) {
    return;
  }
  const items = draft.items();

  room.composer.setAttachments(
    items.map((item) => ({
      attachmentId: item.attachmentId,
      blob: item.file,
      ready: item.status === "ready",
    })),
  );
  elements.input.dataset["hasAttachments"] =
    items.length > 0 ? "true" : "false";

  const list = elements.attachmentPreviews;
  list.replaceChildren();
  list.hidden = items.length === 0;
  for (const [index, item] of items.entries()) {
    list.append(previewEntry(item, index + 1, items.length));
  }
  renderRefusals();
}

/**
 * The pending photo draft for this room, created on first use from the
 * room's upload collaborators. The submit path and the pick path share it.
 * @param {MountableRoom} room
 * @returns {ReturnType<typeof createAttachDraft>}
 */
function draftOf(room) {
  let draft = drafts.get(room);
  if (!draft) {
    draft = createAttachDraft({
      clearTimer: (handle) => room.clock.clearTimer(handle),
      discard: room.discardAttachment ?? (() => Promise.resolve()),
      onChange: () => renderDraft(room),
      // The room clock owns the send wait's timeout, so tests advance
      // it with the scenario instead of a real wall clock.
      setTimer: (fn, delayMs) => room.clock.setTimer(fn, delayMs),
      upload:
        room.uploadAttachment ??
        (() => Promise.reject(new Error("photo upload unavailable"))),
    });
    drafts.set(room, draft);
  }
  return draft;
}

/**
 * Waits, bounded, for the room's photo uploads to settle before a send
 * reads the draft: an upload still in flight when Send is pressed
 * finishes the message once it lands instead of refusing it, and a
 * failed or timed-out upload settles the wait so the composer's own
 * refusal keeps the draft. The outcome is the draft's alone to report;
 * the send path only needs the wait itself.
 * @param {MountableRoom} room
 * @returns {Promise<import("../chat_attach_send_wait.js").AttachSendWaitOutcome>}
 */
export function waitForAttachDraftToSettle(room) {
  return draftOf(room).waitForUploadsToSettle();
}

/**
 * Empties the room's photo draft (its previews come down with it) and clears
 * its refusal alerts, so a refusal the member has already worked past does
 * not stay over the empty composer after a successful send. Called once the
 * queued message owns its photos in the outbox.
 * @param {MountableRoom} room
 */
export function clearAttachDraft(room) {
  if (wiring?.room === room) {
    wiring.refusals = [];
    renderRefusals();
  }
  draftOf(room).clear();
}

/**
 * Adds picked files to the draft, then shows any it refused beside the ones already shown.
 * @param {ReturnType<typeof createAttachDraft>} draft
 * @param {File[]} files
 * @returns {Promise<void>}
 */
async function addPicked(draft, files) {
  const { refusals } = await draft.add(files);
  if (refusals.length === 0 || !wiring) {
    return;
  }
  wiring.refusals = [...new Set([...wiring.refusals, ...refusals])];
  renderRefusals();
}

/**
 * Binds the photo input and the preview controls. Picking files starts their
 * uploads at once; the input resets so picking the same file again fires a
 * fresh change.
 * @param {MountableRoom} room
 * @param {FamilyChatElements} elements
 */
export function wireAttachDraft(room, elements) {
  wiring = { elements, refusals: [], room };
  const draft = draftOf(room);

  elements.attachInput.addEventListener("change", () => {
    const files = [...(elements.attachInput.files ?? [])];
    elements.attachInput.value = "";
    void addPicked(draft, files);
  });

  elements.attachmentPreviews.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }
    const control = event.target.closest(
      '[data-role="attachment-remove"], [data-role="attachment-retry"]',
    );
    if (!(control instanceof HTMLElement)) {
      return;
    }
    const { key } = control.dataset;
    if (!key) {
      return;
    }
    if (control.dataset["role"] === "attachment-remove") {
      draft.remove(key);
    } else {
      draft.retry(key);
    }
  });

  elements.attachmentErrors.addEventListener("click", (event) => {
    if (!(event.target instanceof Element) || !wiring) {
      return;
    }
    const dismiss = event.target.closest('[data-role="attachment-dismiss"]');
    if (!(dismiss instanceof HTMLElement)) {
      return;
    }
    const { message } = dismiss.dataset;
    wiring.refusals = wiring.refusals.filter((refusal) => refusal !== message);
    renderRefusals();
  });
}
