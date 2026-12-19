// What the message composer does, independent of any DOM: validate a draft
// and hand it to the outbox. The key rule (which key press sends) is shared
// with the Codex message box in `chat_keys.js`.
// `mount_browser_composer.js` binds a real `<textarea>`, a real Send
// button, and real key events (through `sendOnKey` in `chat_keys.js`), and
// keeps keyboard focus on the input across a send.
//
// Split into small method-group factories purely to stay under this
// project's max-lines-per-function lint budget.

const MAX_BODY_LENGTH = 4000;

export const EMPTY_DRAFT_REMEDIATION = "Write a message first.";
export const TOO_LONG_REMEDIATION = "Keep messages under 4,000 characters.";
export const QUEUE_REFUSED_REMEDIATION = "Couldn't queue this message.";
export const PHOTO_NOT_READY_REMEDIATION =
  "A photo could not be saved yet. Try again or remove it.";

/**
 * @typedef {object} SubmitResult
 * @property {boolean} queued
 * @property {string | null} clientMessageId
 * @property {string | null} remediation
 */

/**
 * @typedef {{body: string, attachments: {attachmentId: string | null, blob: Blob, ready: boolean}[]}} DraftState
 */

/**
 * What a successful send hands the store so it can put the member's own
 * message on screen. `status` is left to the store, which reads it from the
 * outbox it shares with this composer.
 * @typedef {{
 *   clientMessageId: string,
 *   body: string,
 *   senderKind: string,
 *   senderDisplayName: string,
 *   replyToMessageId?: string,
 *   attachments?: {id: string, blob?: Blob}[],
 * }} QueuedMessage
 */

/**
 * @typedef {{
 *   appendLine: (text?: string) => void,
 *   draft: () => string,
 *   draftAttachments: () => DraftState["attachments"],
 *   remediation: () => string | null,
 *   setAttachments: (attachments: DraftState["attachments"]) => void,
 *   type: (body: string) => void,
 * }} DraftMethods
 */

/** @typedef {{submit: () => Promise<SubmitResult>}} SubmitMethod */

/**
 * @param {DraftState} draftState
 * @param {{remediationMessage: string | null}} state
 * @returns {DraftMethods}
 */
function createDraftMethods(draftState, state) {
  return {
    /** @param {string} [text] */
    appendLine(text = "") {
      draftState.body = `${draftState.body}\n${text}`;
    },

    draft() {
      return draftState.body;
    },

    /** @returns {{attachmentId: string | null, blob: Blob, ready: boolean}[]} */
    draftAttachments() {
      return draftState.attachments;
    },

    remediation() {
      return state.remediationMessage;
    },

    /**
     * The photos the browser mount picked for this draft, in pick order.
     * @param {{attachmentId: string | null, blob: Blob, ready: boolean}[]} attachments
     */
    setAttachments(attachments) {
      draftState.attachments = attachments;
    },

    /** @param {string} body */
    type(body) {
      draftState.body = body;
    },
  };
}

/**
 * The remediation as it stands now. Read after the queue is awaited, it can
 * hold what `onQueueFull` (see `family_chat.js`) wrote during that wait.
 * @param {{remediationMessage: string | null}} state
 * @returns {string | null}
 */
function currentRemediation(state) {
  return state.remediationMessage;
}

/**
 * @param {{remediationMessage: string | null}} state
 * @param {string | null} message
 * @returns {SubmitResult}
 */
function refuse(state, message) {
  state.remediationMessage = message;
  return { clientMessageId: null, queued: false, remediation: message };
}

/**
 * Read, not consumed: the target is only cleared once the queue has actually
 * accepted the message, so a refusal leaves the member with both their text
 * and the message they were answering.
 * @param {import("./reply_target.js").ReplyTargetStore | undefined} replyTarget
 * @returns {{replyToMessageId?: string}}
 */
function sendOptionsFor(replyTarget) {
  const replyToMessageId = replyTarget?.current()?.messageId ?? undefined;
  return replyToMessageId === undefined ? {} : { replyToMessageId };
}

/**
 * @param {(message: QueuedMessage) => void} onQueued
 * @param {import("./reply_target.js").ReplyTargetStore | undefined} replyTarget
 * @param {{clientMessageId: string, body: string, sendOptions: {replyToMessageId?: string, attachmentIds?: string[], attachmentBlobs?: Blob[]}, attachments: {attachmentId: string, blob: Blob}[]}} accepted
 */
function publishQueued(
  onQueued,
  replyTarget,
  { clientMessageId, body, sendOptions, attachments },
) {
  // The draft and the target clear at the same moment but for different
  // reasons, which is why they are separate pieces of state: the draft
  // belongs to the input, the target belongs to the room.
  replyTarget?.clear();

  // The member's own message goes on screen from here rather than from the
  // browser mount, so every caller -- real DOM or not -- shows it in the same
  // place: at the end of the window, where sending scrolls to.
  onQueued({
    body,
    clientMessageId,
    senderDisplayName: "You",
    senderKind: "user",
    ...sendOptions,
    ...(attachments.length === 0
      ? {}
      : {
          attachments: attachments.map((attachment) => ({
            blob: attachment.blob,
            id: attachment.attachmentId,
          })),
        }),
  });
}

/**
 * Validates the draft as it stands and builds the queue request, or names
 * the refusal. A blank body goes through only with photos attached; a photo
 * not ready refuses the send without touching the draft. The browser
 * mount waits for in-flight uploads to settle before submitting (see
 * `mount_attach_draft.js`), so this refusal is the guard for an upload
 * that failed or outlived that bounded wait, not the fast-click path.
 * @param {DraftState} draftState
 * @param {import("./reply_target.js").ReplyTargetStore | undefined} replyTarget
 * @returns {{refusal: string} | {body: string, attachments: DraftState["attachments"], queuedAttachments: {attachmentId: string, blob: Blob}[], sendOptions: {replyToMessageId?: string, attachmentIds?: string[], attachmentBlobs?: Blob[]}}}
 */
function prepareSend(draftState, replyTarget) {
  const body = draftState.body.trim();
  const { attachments } = draftState;
  if (!body && attachments.length === 0) {
    return { refusal: EMPTY_DRAFT_REMEDIATION };
  }
  if (attachments.some((attachment) => !attachment.ready)) {
    return { refusal: PHOTO_NOT_READY_REMEDIATION };
  }
  if (body.length > MAX_BODY_LENGTH) {
    return { refusal: TOO_LONG_REMEDIATION };
  }

  const queuedAttachments = attachments.flatMap((attachment) =>
    attachment.attachmentId === null
      ? []
      : [{ attachmentId: attachment.attachmentId, blob: attachment.blob }],
  );
  const sendOptions = {
    ...sendOptionsFor(replyTarget),
    ...(queuedAttachments.length === 0
      ? {}
      : {
          attachmentBlobs: queuedAttachments.map(
            (attachment) => attachment.blob,
          ),
          attachmentIds: queuedAttachments.map(
            (attachment) => attachment.attachmentId,
          ),
        }),
  };
  return { attachments, body, queuedAttachments, sendOptions };
}

/**
 * @param {DraftState} draftState
 * @param {{remediationMessage: string | null}} state
 * @param {{send: (body: string, opts?: {replyToMessageId?: string, attachmentIds?: string[], attachmentBlobs?: Blob[]}) => Promise<string | null>}} outbox
 * @param {(message: QueuedMessage) => void} onQueued
 * @param {import("./reply_target.js").ReplyTargetStore | undefined} replyTarget
 * @returns {SubmitMethod}
 */
function createSubmitMethod(draftState, state, outbox, onQueued, replyTarget) {
  return {
    /** @returns {Promise<SubmitResult>} */
    async submit() {
      state.remediationMessage = null;
      const prepared = prepareSend(draftState, replyTarget);
      if ("refusal" in prepared) {
        return refuse(state, prepared.refusal);
      }
      const { body, attachments, queuedAttachments, sendOptions } = prepared;

      // Cleared before the queue is awaited so the input is usable again
      // immediately; a refusal below puts the text back rather than losing
      // what the member wrote.
      draftState.body = "";
      draftState.attachments = [];

      const clientMessageId = await outbox.send(body, sendOptions);
      if (clientMessageId === null) {
        draftState.body = body;
        draftState.attachments = attachments;
        // `onQueueFull` (see `family_chat.js`) may already have written a
        // more specific remediation into the shared state by now.
        return refuse(
          state,
          currentRemediation(state) ?? QUEUE_REFUSED_REMEDIATION,
        );
      }

      publishQueued(onQueued, replyTarget, {
        attachments: queuedAttachments,
        body,
        clientMessageId,
        sendOptions,
      });
      return { clientMessageId, queued: true, remediation: null };
    },
  };
}

/**
 * `replyTarget` is optional: a composer with none sends without a reply target.
 * @param {{
 *   outbox: {send: (body: string, opts?: {replyToMessageId?: string, attachmentIds?: string[], attachmentBlobs?: Blob[]}) => Promise<string | null>},
 *   state: {remediationMessage: string | null},
 *   onQueued?: (message: QueuedMessage) => void,
 *   replyTarget?: import("./reply_target.js").ReplyTargetStore,
 * }} options
 * @returns {DraftMethods & SubmitMethod}
 */
export function createComposer({
  outbox,
  state,
  onQueued = () => {
    // Without a listener nothing else shows the queued message.
  },
  replyTarget,
}) {
  /** @type {DraftState} */
  const draftState = { attachments: [], body: "" };
  return {
    ...createDraftMethods(draftState, state),
    ...createSubmitMethod(draftState, state, outbox, onQueued, replyTarget),
  };
}
