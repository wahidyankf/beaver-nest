// Structural walkers proving picked bytes hold a whole photo of their
// format: PNG chunks with their CRCs, JPEG markers to the end-of-image,
// GIF blocks to the trailer, and WebP RIFF chunks that fit the bytes.
// Shared with the dispatcher in `photo_bytes.js`.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/**
 * @param {Uint8Array} bytes
 * @param {ArrayLike<number>} part
 * @returns {boolean}
 */
export function startsWith(bytes, part) {
  for (let index = 0; index < part.length; index += 1) {
    if (bytes[index] !== part[index]) {
      return false;
    }
  }
  return true;
}

/**
 * @param {Uint8Array} bytes
 * @param {number} index
 * @returns {number} the byte at `index`, or 0 past the end
 */
function byteAt(bytes, index) {
  return bytes[index] ?? 0;
}

/**
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @returns {number} the unsigned big-endian word at `offset`
 */
function be32(bytes, offset) {
  return (
    (byteAt(bytes, offset) * 0x1_00_00_00 +
      ((byteAt(bytes, offset + 1) << 16) |
        (byteAt(bytes, offset + 2) << 8) |
        byteAt(bytes, offset + 3))) >>>
    0
  );
}

/**
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @returns {number}
 */
function be16(bytes, offset) {
  return (byteAt(bytes, offset) << 8) | byteAt(bytes, offset + 1);
}

/**
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @returns {number} the unsigned little-endian word at `offset`
 */
export function le32(bytes, offset) {
  return (
    (byteAt(bytes, offset) |
      (byteAt(bytes, offset + 1) << 8) |
      (byteAt(bytes, offset + 2) << 16) |
      (byteAt(bytes, offset + 3) << 24)) >>>
    0
  );
}

/**
 * @param {Uint8Array} bytes
 * @param {number} from
 * @param {number} to - exclusive
 * @returns {number}
 */
function crc32(bytes, from, to) {
  let crc = 0xff_ff_ff_ff;
  for (let i = from; i < to; i += 1) {
    const byte = bytes[i] ?? 0;
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
}

/**
 * @param {Uint8Array} bytes
 * @param {number} from
 * @param {number} to - exclusive
 * @returns {string}
 */
function ascii(bytes, from, to) {
  return [...bytes.subarray(from, to)]
    .map((byte) => String.fromCodePoint(byte))
    .join("");
}

/**
 * Whether the first chunk's IHDR data, at `dataAt`, names a valid image.
 * @param {Uint8Array} bytes
 * @param {number} dataAt
 * @returns {boolean}
 */
function pngHeaderOk(bytes, dataAt) {
  const width = be32(bytes, dataAt);
  const height = be32(bytes, dataAt + 4);
  const bitDepth = bytes[dataAt + 8];
  const colorType = bytes[dataAt + 9];
  const validBitDepth = [1, 2, 4, 8, 16].includes(bitDepth ?? -1);
  const validColor = [0, 2, 3, 4, 6].includes(colorType ?? -1);
  if (!validBitDepth || !validColor) {
    return false;
  }
  if (width === 0 || height === 0 || width >= 2 ** 31 || height >= 2 ** 31) {
    return false;
  }
  if (bytes[dataAt + 10] !== 0 || bytes[dataAt + 11] !== 0) {
    return false;
  }
  return bytes[dataAt + 12] === 0 || bytes[dataAt + 12] === 1;
}

/**
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
export function pngOk(bytes) {
  let offset = 8;
  let first = true;
  let seenIdat = false;
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) {
      return false;
    }
    const length = be32(bytes, offset);
    const typeAt = offset + 4;
    const dataAt = typeAt + 4;
    const crcAt = dataAt + length;
    if (crcAt + 4 > bytes.length) {
      return false;
    }
    const type = ascii(bytes, typeAt, dataAt);
    if (!/^[A-Za-z]{4}$/u.test(type)) {
      return false;
    }
    if (crc32(bytes, typeAt, crcAt) !== be32(bytes, crcAt)) {
      return false;
    }
    if (first) {
      if (type !== "IHDR" || length !== 13 || !pngHeaderOk(bytes, dataAt)) {
        return false;
      }
    } else if (type === "IHDR") {
      return false;
    }
    if (type === "IEND") {
      return length === 0 && crcAt + 4 === bytes.length && seenIdat;
    }
    if (type === "IDAT") {
      seenIdat = true;
    }
    first = false;
    offset = crcAt + 4;
  }
  return false;
}

const SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

/**
 * Scans JPEG entropy-coded data from `start`: stuffed 0xFF00 and restart
 * markers are data, the next real marker resumes the walk.
 * @param {Uint8Array} bytes
 * @param {number} start
 * @returns {number} the next marker's offset, or -1 when the bytes end first
 */
function jpegScanData(bytes, start) {
  let i = start;
  for (;;) {
    if (i >= bytes.length) {
      return -1;
    }
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    const next = bytes[i + 1];
    if (next === 0x00 || (next !== undefined && next >= 0xd0 && next <= 0xd7)) {
      i += 2;
      continue;
    }
    return i;
  }
}

/**
 * Whether a start-of-frame segment's data, at `dataAt`, names a valid image.
 * @param {Uint8Array} bytes
 * @param {number} dataAt
 * @returns {boolean}
 */
function jpegFrameOk(bytes, dataAt) {
  const precision = bytes[dataAt];
  const height = be16(bytes, dataAt + 1);
  const width = be16(bytes, dataAt + 3);
  const validPrecision = [8, 9, 10, 11, 12].includes(precision ?? -1);
  return validPrecision && height !== 0 && width !== 0;
}

/**
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
export function jpegOk(bytes) {
  let offset = 2;
  let seenSof = false;
  for (;;) {
    // Skip 0xFF fill bytes before a marker.
    while (bytes[offset] === 0xff && bytes[offset + 1] === 0xff) {
      offset += 1;
    }
    if (bytes[offset] !== 0xff) {
      return false;
    }
    const marker = bytes[offset + 1];
    if (marker === undefined) {
      return false;
    }
    if (marker === 0xd9) {
      return seenSof && offset + 2 === bytes.length;
    }
    if (
      (marker >= 0xd0 && marker <= 0xd7) ||
      marker === 0x01 ||
      marker === 0x00
    ) {
      return false;
    }
    const length = be16(bytes, offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length) {
      return false;
    }
    const dataAt = offset + 4;
    if (marker === 0xda) {
      if (!seenSof) {
        return false;
      }
      const resumed = jpegScanData(bytes, offset + 2 + length);
      if (resumed < 0) {
        return false;
      }
      offset = resumed;
      continue;
    }
    if (SOF_MARKERS.has(marker)) {
      if (!jpegFrameOk(bytes, dataAt)) {
        return false;
      }
      seenSof = true;
    }
    offset += 2 + length;
  }
}

/**
 * @param {number | undefined} packed - the packed-fields byte
 * @param {number} flagBit - the bit marking a colour table
 * @returns {number} the colour table's byte count (0 when the bit is clear)
 */
function colorTableSize(packed, flagBit) {
  if (packed === undefined || (packed & flagBit) === 0) {
    return 0;
  }
  return 3 * 2 ** ((packed & 0x07) + 1);
}

/**
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
export function gifOk(bytes) {
  if (bytes.length < 13) {
    return false;
  }
  const width = byteAt(bytes, 6) | (byteAt(bytes, 7) << 8);
  const height = byteAt(bytes, 8) | (byteAt(bytes, 9) << 8);
  if (width === 0 || height === 0) {
    return false;
  }
  let offset = 13 + colorTableSize(bytes[10], 0x80);
  if (offset > bytes.length) {
    return false;
  }
  for (;;) {
    const block = bytes[offset];
    if (block === 0x3b) {
      return offset === bytes.length - 1;
    }
    if (block === 0x21) {
      offset += 2;
    } else if (block === 0x2c) {
      const imageWidth =
        byteAt(bytes, offset + 5) | (byteAt(bytes, offset + 6) << 8);
      const imageHeight =
        byteAt(bytes, offset + 7) | (byteAt(bytes, offset + 8) << 8);
      if (imageWidth === 0 || imageHeight === 0) {
        return false;
      }
      const afterTable = offset + 10 + colorTableSize(bytes[offset + 9], 0x80);
      if (afterTable + 1 > bytes.length) {
        return false;
      }
      // Past the LZW minimum code size byte.
      offset = afterTable + 1;
    } else {
      return false;
    }
    // Sub-blocks: a size byte, that many bytes, ending with a zero size.
    for (;;) {
      const size = bytes[offset];
      if (size === undefined) {
        return false;
      }
      offset += 1;
      if (size === 0) {
        break;
      }
      if (offset + size > bytes.length) {
        return false;
      }
      offset += size;
    }
  }
}

/**
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
export function webpOk(bytes) {
  let offset = 12;
  let seenImage = false;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) {
      return false;
    }
    const fourcc = ascii(bytes, offset, offset + 4);
    const length = le32(bytes, offset + 4);
    const dataAt = offset + 8;
    if (dataAt + length > bytes.length) {
      return false;
    }
    if (fourcc === "VP8X") {
      if (length < 10) {
        return false;
      }
      seenImage = true;
    } else if (fourcc === "VP8L") {
      if (length < 5 || bytes[dataAt] !== 0x2f) {
        return false;
      }
      seenImage = true;
    } else if (fourcc === "VP8 ") {
      if (length < 10) {
        return false;
      }
      if (
        bytes[dataAt + 3] !== 0x9d ||
        bytes[dataAt + 4] !== 0x01 ||
        bytes[dataAt + 5] !== 0x2a
      ) {
        return false;
      }
      const width =
        (byteAt(bytes, dataAt + 6) | (byteAt(bytes, dataAt + 7) << 8)) &
        0x3f_ff;
      const height =
        (byteAt(bytes, dataAt + 8) | (byteAt(bytes, dataAt + 9) << 8)) &
        0x3f_ff;
      if (width === 0 || height === 0) {
        return false;
      }
      seenImage = true;
    }
    offset = dataAt + length + (length % 2);
  }
  return seenImage && offset === bytes.length;
}
