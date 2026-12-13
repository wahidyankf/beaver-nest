// Starts a draft item's upload and tracks its settling promise, split
// from `chat_attach_draft.js` to stay inside this project's line
// budgets. The tracked promise resolves only after the item's status
// (and the caller's `onChange` mirror of it) has landed, so the send
// wait in `chat_attach_send_wait.js` observes ready drafts, not just
// settled network calls.

/** @typedef {import("./chat_attach_draft.js").AttachDraftItem} AttachDraftItem */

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
    const settledUpload = upload(item.file).then(
      ({ id }) => {
        item.status = "ready";
        item.attachmentId = id;
        onChange();
      },
      () => {
        item.status = "failed";
        item.error = uploadFailedMessage;
        onChange();
      },
    );
    pendingUploads.set(item.key, settledUpload);
    const forget = () => pendingUploads.delete(item.key);
    void settledUpload.then(forget, forget);
  };
}
