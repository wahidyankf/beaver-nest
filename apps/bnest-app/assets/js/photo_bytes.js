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
 * The media type of bytes that hold a whole photo, or null when they do not:
 * a raster signature plus the structure that proves the bytes decode.
 * @param {Uint8Array} bytes
 * @returns {string | null}
 */
export function sniffPhoto(bytes) {
  if (startsWith(bytes, [137, 80, 78, 71, 13, 10, 26, 10]))
    return pngOk(bytes) ? "image/png" : null;
  if (startsWith(bytes, [255, 216, 255]))
    return jpegOk(bytes) ? "image/jpeg" : null;
  if (
    startsWith(bytes, [71, 73, 70, 56, 55, 97]) ||
    startsWith(bytes, [71, 73, 70, 56, 57, 97])
  )
    return gifOk(bytes) ? "image/gif" : null;
  if (
    startsWith(bytes, [82, 73, 70, 70]) &&
    le32(bytes, 4) === bytes.length - 8 &&
    startsWith(bytes.subarray(8), [87, 69, 66, 80])
  )
    return webpOk(bytes) ? "image/webp" : null;
  return null;
}
