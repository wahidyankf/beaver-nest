// The photos a message carries, rendered above its text in boxes of one
// fixed size whether the photo has loaded or not. A committed photo opens
// its full image in a new tab; a pending one shows the draft's own blob
// (always readable) or, once uploaded, the owner's preview route.

/**
 * @typedef {import("./message_render.js").RenderableMessage} RenderableMessage
 */

/**
 * The page's document, or undefined in a realm without one (a Node test): the DOM types declare it always present.
 * @returns {Document | undefined}
 */
function pageDocument() {
  return globalThis.document;
}

/**
 * @param {Blob | undefined} blob
 * @returns {string}
 */
function previewUrlOf(blob) {
  if (!blob) {
    return "";
  }
  const viewUrl = pageDocument()?.defaultView?.URL ?? globalThis.URL;
  try {
    // A realm with no `URL` throws on this check and takes the fallback below.
    if ("createObjectURL" in viewUrl) {
      return viewUrl.createObjectURL(blob);
    }
  } catch {
    // A foreign realm's URL rejecting this blob: the id route below is the
    // fallback, so a preview is never worth failing the row over.
  }
  return "";
}

/**
 * The address a pending photo shows: the upload's own preview, else the draft's blob, else the owner's preview route.
 * @param {NonNullable<RenderableMessage["attachments"]>[number]} photo
 * @returns {string}
 */
function pendingPhotoSrc(photo) {
  if (photo.previewUrl) {
    return photo.previewUrl;
  }
  const blobUrl = previewUrlOf(photo.blob);
  if (blobUrl) {
    return blobUrl;
  }
  return photo.id ? `/family-chat/attachments/${photo.id}` : "";
}

/**
 * @param {RenderableMessage} message
 * @param {boolean} pending
 * @returns {HTMLElement | null}
 */
export function photosNode(message, pending) {
  const ids = message.attachmentIds ?? [];
  const pendingPhotos = message.attachments ?? [];
  const sources = pending
    ? pendingPhotos.map((photo) => ({
        id: photo.id,
        src: pendingPhotoSrc(photo),
      }))
    : ids.map((id) => ({ id, src: `/family-chat/attachments/${id}` }));
  const visible = sources.filter((photo) => photo.src !== "");
  if (visible.length === 0) {
    return null;
  }

  const strip = document.createElement("div");
  strip.dataset["role"] = "message-attachments";
  for (const photo of visible) {
    const image = document.createElement("img");
    image.dataset["role"] = "message-attachment";
    image.src = photo.src;
    image.alt = "Attached photo";
    image.width = 112;
    image.height = 112;
    image.loading = "lazy";
    image.decoding = "async";
    if (pending || !photo.id) {
      strip.append(image);
    } else {
      const link = document.createElement("a");
      link.dataset["role"] = "message-attachment-link";
      link.href = photo.src;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.append(image);
      strip.append(link);
    }
  }
  return strip;
}
