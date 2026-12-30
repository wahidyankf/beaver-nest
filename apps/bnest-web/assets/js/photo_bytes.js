// Whether picked bytes are a decodable photo, not only signed like one: the
// browser mirror of the server's `PhotoBytes` rules. Each format's own
// structure is walked in `photo_format_checks.js`; this module only names the
// format by its signature and asks whether its bytes hold a whole photo.

import {
  gifOk,
  jpegOk,
  le32,
  pngOk,
  startsWith,
  webpOk,
} from "./photo_format_checks.js";

/**
 * The bytes of a signature written as text, one byte per character (every character is below U+0100).
 * @param {string} text
 * @returns {Uint8Array}
 */
function signatureBytes(text) {
  return Uint8Array.from(text, (char) => char.codePointAt(0) ?? 0);
}

const PNG_SIGNATURE = signatureBytes("\u0089PNG\r\n\u001A\n");
const JPEG_SIGNATURE = signatureBytes("\u00FF\u00D8\u00FF");
const GIF87A_SIGNATURE = signatureBytes("GIF87a");
const GIF89A_SIGNATURE = signatureBytes("GIF89a");
const RIFF_SIGNATURE = signatureBytes("RIFF");
const WEBP_SIGNATURE = signatureBytes("WEBP");
/** A RIFF file stores its size, less this eight-byte header, at this offset. */
const RIFF_SIZE_OFFSET = 4;
const RIFF_HEADER_BYTES = 8;

/**
 * The media type of bytes that hold a whole photo, or null when they do not:
 * a raster signature plus the structure that proves the bytes decode.
 * @param {Uint8Array} bytes
 * @returns {string | null}
 */
export function sniffPhoto(bytes) {
  if (startsWith(bytes, PNG_SIGNATURE)) {
    return pngOk(bytes) ? "image/png" : null;
  }
  if (startsWith(bytes, JPEG_SIGNATURE)) {
    return jpegOk(bytes) ? "image/jpeg" : null;
  }
  if (
    startsWith(bytes, GIF87A_SIGNATURE) ||
    startsWith(bytes, GIF89A_SIGNATURE)
  ) {
    return gifOk(bytes) ? "image/gif" : null;
  }
  if (
    startsWith(bytes, RIFF_SIGNATURE) &&
    le32(bytes, RIFF_SIZE_OFFSET) === bytes.length - RIFF_HEADER_BYTES &&
    startsWith(bytes.subarray(RIFF_HEADER_BYTES), WEBP_SIGNATURE)
  ) {
    return webpOk(bytes) ? "image/webp" : null;
  }
  return null;
}
