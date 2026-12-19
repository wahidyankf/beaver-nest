// Starts a draft item's upload and tracks its settling promise, split
// from `chat_attach_draft.js` to stay inside this project's line
// budgets. The tracked promise resolves only after the item's status
// (and the caller's `onChange` mirror of it) has landed, so the send
// wait in `chat_attach_send_wait.js` observes ready drafts, not just
// settled network calls.

/** @typedef {import("./chat_attach_draft.js").AttachDraftItem} AttachDraftItem */

/**
 * Mirrors an upload's outcome onto its draft item. A failure of the mirror
 * itself (`onChange` throwing) rejects the returned promise; it is not read
 * as a failed upload.
 * @param {Promise<{id: string}>} uploading
 * @param {AttachDraftItem} item
 * @param {() => void} onChange
 * @param {string} uploadFailedMessage
 * @returns {Promise<void>}
 */
async function settleItem(uploading, item, onChange, uploadFailedMessage) {
  /** @type {{id: string}} */
  let uploaded;
  try {
    uploaded = await uploading;
  } catch {
    item.status = "failed";
    item.error = uploadFailedMessage;
    onChange();
    return;
  }
  item.status = "ready";
  item.attachmentId = uploaded.id;
  onChange();
}

/**
 * Drops an item's tracked upload once it has settled, either way.
 * @param {Map<string, Promise<void>>} pendingUploads
 * @param {string} key
 * @param {Promise<void>} settledUpload
 * @returns {Promise<void>}
 */
async function forgetWhenSettled(pendingUploads, key, settledUpload) {
  try {
    await settledUpload;
  } catch {
    // The item already shows how its upload ended; tracking ends either way.
  }
  pendingUploads.delete(key);
}

/**
 * @param {{
 *   upload: (file: File) => Promise<{id: string}>,
 *   onChange: () => void,
 *   pendingUploads: Map<string, Promise<void>>,
 *   uploadFailedMessage: string,
 * }} hooks
 * @returns {(item: AttachDraftItem) => void}
 */
export function createUploader({
  upload,
  onChange,
  pendingUploads,
  uploadFailedMessage,
}) {
  return (item) => {
    item.status = "uploading";
    item.error = null;
    onChange();
    // Called here, not inside `settleItem`, so an upload that throws before
    // returning a promise still throws to the caller.
    const uploading = upload(item.file);
    const settledUpload = settleItem(
      uploading,
      item,
      onChange,
      uploadFailedMessage,
    );
    pendingUploads.set(item.key, settledUpload);
    void forgetWhenSettled(pendingUploads, item.key, settledUpload);
  };
}
