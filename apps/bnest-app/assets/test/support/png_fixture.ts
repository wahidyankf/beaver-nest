// A real one-by-one PNG for the attachment tests: the production draft walks the PNG chunks, so only bytes a decoder
// can open earn a preview.

/** The whole image, base64-encoded. */
const ONE_PIXEL_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
/** How many bytes the PNG signature takes at the start of every PNG file. */
const PNG_SIGNATURE_LENGTH = 8;

/**
 * A fresh copy of the one-by-one PNG's bytes.
 * @returns {Uint8Array} The bytes of the whole image.
 */
export function onePixelPng(): Uint8Array {
  return Uint8Array.from(
    atob(ONE_PIXEL_PNG_BASE64),
    (character) => character.codePointAt(0) ?? 0,
  );
}

/**
 * Only the PNG signature: the start of a file that claims to be a PNG and is not one.
 * @returns {Uint8Array} The eight signature bytes.
 */
export function pngSignature(): Uint8Array {
  return onePixelPng().slice(0, PNG_SIGNATURE_LENGTH);
}
