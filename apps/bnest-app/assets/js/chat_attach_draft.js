// The browser-side pending photo draft Family Chat sends from. The Codex
// composer keeps its pending photos on the server (LiveView uploads); this
// draft keeps them here: each picked file is sniffed by its bytes, previewed
// from an object URL, and uploaded at once through the caller's `upload`, so
// the message that eventually queues already names server ids. A failed
// upload stays on the draft with its file intact, so retrying it never asks
// the member to pick the photo again. Removing a ready photo discards it on
// the server through `discard`.

import { sniffPhoto } from "./photo_bytes.js";
import { sendWaitMethods } from "./chat_attach_send_wait.js";
import { createUploader } from "./chat_attach_upload.js";

export const ATTACH_MAX_COUNT = 4;
export const ATTACH_MAX_BYTES = 5 * 1024 * 1024;

export const ATTACH_REFUSAL_MESSAGES = Object.freeze({
  empty: "This file is empty.",
  tooLarge: "Each photo must be 5 MiB or smaller.",
  unsupported: "Only PNG, JPEG, GIF or WebP photos can be attached.",
  tooMany: "You can attach up to 4 photos.",
  uploadFailed: "The photo could not be saved. Try again.",
});

/**
 * @typedef {object} AttachDraftItem
 * @property {string} key
 * @property {File} file
 * @property {string} previewUrl object URL of `file`, or "" when unavailable
 * @property {"uploading" | "ready" | "failed"} status
 * @property {string | null} attachmentId the server id once ready
 * @property {string | null} error the words a failed upload shows
 */

/**
 * @param {File} file
 * @returns {Promise<"empty" | "tooLarge" | "unsupported" | null>} the refusal reason key, or null
 */
async function refusalFor(file) {
  if (file.size === 0) return "empty";
  if (file.size > ATTACH_MAX_BYTES) return "tooLarge";
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (sniffPhoto(bytes) === null) return "unsupported";
  // Where the browser can decode, a payload it cannot open is refused too:
  // the structural walk cannot see a corrupt compressed stream inside an
  // otherwise well-formed container.
  if (typeof globalThis.createImageBitmap === "function") {
    try {
      const bitmap = await globalThis.createImageBitmap(file);
      const decodable = bitmap.width > 0 && bitmap.height > 0;
      bitmap.close();
      if (!decodable) return "unsupported";
    } catch (error) {
      // A TypeError means this realm's decoder will not take a File at all
      // (a test DOM shim), not that the bytes failed to decode; only a real
      // decode rejection refuses the photo.
      if (!(error instanceof TypeError)) return "unsupported";
    }
  }
  return null;
}

/** @param {AttachDraftItem[]} items */
function readMethods(items) {
  return {
    /** @returns {AttachDraftItem[]} the draft items in pick order */
    items() {
      return [...items];
    },
    /** @returns {string[]} the server ids of the ready photos, in pick order */
    readyIds() {
      return items.flatMap((item) =>
        item.status === "ready" && item.attachmentId !== null
          ? [item.attachmentId]
          : [],
      );
    },
    /** @returns {boolean} true while any photo is not ready to send */
    hasUnready() {
      return items.some((item) => item.status !== "ready");
    },
  };
}

/**
 * @param {AttachDraftItem[]} items
 * @param {{
 *   startUpload: (item: AttachDraftItem) => void,
 *   discard: (id: string) => Promise<void> | void,
 *   revokeObjectURL: (url: string) => void,
 *   onChange: () => void,
 * }} hooks
 */
function editMethods(
  items,
  { startUpload, discard, revokeObjectURL, onChange },
) {
  return {
    /**
     * Re-uploads one failed photo from the file the draft kept.
     * @param {string} key
     * @returns {boolean} whether the item was there to retry
     */
    retry(key) {
      const item = items.find((candidate) => candidate.key === key);
      if (!item || item.status !== "failed") return false;
      startUpload(item);
      return true;
    },
    /**
     * Drops one photo from the draft, discarding its server copy when it
     * already uploaded.
     * @param {string} key
     * @returns {boolean} whether the item was there to remove
     */
    remove(key) {
      const index = items.findIndex((candidate) => candidate.key === key);
      const item = items[index];
      if (!item) return false;
      items.splice(index, 1);
      revokeObjectURL(item.previewUrl);
      if (item.attachmentId !== null) void discard(item.attachmentId);
      onChange();
      return true;
    },
    /** Empties the draft, revoking every preview URL. Server copies are the caller's to discard. */
    clear() {
      for (const item of items) revokeObjectURL(item.previewUrl);
      items.length = 0;
      onChange();
    },
  };
}

/**
 * @param {AttachDraftItem[]} items
 * @param {{
 *   startUpload: (item: AttachDraftItem) => void,
 *   createObjectURL: (file: File) => string,
 *   onChange: () => void,
 *   sequence: () => number,
 * }} hooks
 * @param {Iterable<File>} files
 * @returns {Promise<{refusals: string[]}>}
 */
async function addFiles(items, hooks, files) {
  const { startUpload, createObjectURL, onChange, sequence } = hooks;
  const picked = [...files];
  // Every pick is sniffed first, in parallel; the draft then takes them in
  // pick order, refusing whatever would pass the count of four.
  const reasons = await Promise.all(picked.map((file) => refusalFor(file)));
  /** @type {string[]} */
  const refusals = [];
  picked.forEach((file, index) => {
    if (items.length >= ATTACH_MAX_COUNT) {
      refusals.push(ATTACH_REFUSAL_MESSAGES.tooMany);
      return;
    }
    const reason = reasons[index];
    if (reason !== null && reason !== undefined) {
      refusals.push(ATTACH_REFUSAL_MESSAGES[reason]);
      return;
    }
    /** @type {AttachDraftItem} */
    const item = {
      key: `photo-${sequence()}`,
      file,
      previewUrl: createObjectURL(file),
      status: "uploading",
      attachmentId: null,
      error: null,
    };
    items.push(item);
    startUpload(item);
  });
  if (refusals.length > 0) onChange();
  return { refusals };
}

/**
 * The page URL helpers, from the page's own realm: a foreign realm's
 * `createObjectURL` rejects this realm's `File`, and a preview is never
 * worth failing the pick over.
 * @param {File} file
 * @returns {string}
 */
function defaultCreateObjectURL(file) {
  const viewUrl = globalThis.document?.defaultView?.URL ?? globalThis.URL;
  try {
    return viewUrl && "createObjectURL" in viewUrl
      ? viewUrl.createObjectURL(file)
      : "";
  } catch {
    return "";
  }
}

/** @param {string} url */
function defaultRevokeObjectURL(url) {
  const viewUrl = globalThis.document?.defaultView?.URL ?? globalThis.URL;
  try {
    if (url && viewUrl && "revokeObjectURL" in viewUrl)
      viewUrl.revokeObjectURL(url);
  } catch {
    // Already gone; revoking is cleanup, not behavior.
  }
}

/**
 * The draft's pick entry point: validates and tracks picked files
 * (refused files are reported and never enter the draft; accepted ones
 * start uploading at once) and keeps the pick itself tracked, so a
 * send's wait also covers a photo still being sniffed.
 * @param {AttachDraftItem[]} items
 * @param {{
 *   startUpload: (item: AttachDraftItem) => void,
 *   createObjectURL: (file: File) => string,
 *   onChange: () => void,
 * }} hooks
 * @param {Set<Promise<unknown>>} pendingAdds
 */
function addMethod(items, hooks, pendingAdds) {
  let counter = 0;
  const sequenced = {
    ...hooks,
    sequence: () => {
      counter += 1;
      return counter;
    },
  };
  return {
    /** @param {Iterable<File>} files */
    add(files) {
      const adding = addFiles(items, sequenced, files);
      pendingAdds.add(adding);
      const forget = () => pendingAdds.delete(adding);
      void adding.then(forget, forget);
      return adding;
    },
  };
}

/**
 * Creates one browser-side pending photo draft.
 * @param {{
 *   upload: (file: File) => Promise<{id: string}>,
 *   discard?: (id: string) => Promise<void> | void,
 *   onChange?: () => void,
 *   createObjectURL?: (file: File) => string,
 *   revokeObjectURL?: (url: string) => void,
 *   setTimer?: (fn: () => void, delayMs: number) => unknown,
 *   clearTimer?: (handle: unknown) => void,
 * }} options
 */
export function createAttachDraft({
  upload,
  discard = () => Promise.resolve(),
  onChange = () => {},
  createObjectURL = defaultCreateObjectURL,
  revokeObjectURL = defaultRevokeObjectURL,
  setTimer = (fn, delayMs) => setTimeout(fn, delayMs),
  clearTimer = (handle) =>
    clearTimeout(
      /** @type {number} */
      (handle),
    ),
}) {
  /** @type {AttachDraftItem[]} */
  const items = [];
  /** @type {Map<string, Promise<void>>} */
  const pendingUploads = new Map();
  /** @type {Set<Promise<unknown>>} */
  const pendingAdds = new Set();
  const startUpload = createUploader({
    upload,
    onChange,
    pendingUploads,
    uploadFailedMessage: ATTACH_REFUSAL_MESSAGES.uploadFailed,
  });
  return {
    ...readMethods(items),
    ...editMethods(items, { startUpload, discard, revokeObjectURL, onChange }),
    ...sendWaitMethods({
      items,
      pendingUploads,
      pendingAdds,
      setTimer,
      clearTimer,
    }),
    ...addMethod(
      items,
      { startUpload, createObjectURL, onChange },
      pendingAdds,
    ),
  };
}
