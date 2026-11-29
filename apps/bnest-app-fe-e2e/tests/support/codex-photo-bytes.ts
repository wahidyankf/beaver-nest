// Synthetic photo bytes for the Codex attachment scenarios: a PNG signature with padding. The server checks the signature,
// so these bytes are accepted as a photo, and they carry no real image.

export const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

export function photoBytes(): Buffer {
  return Buffer.concat([PNG_SIGNATURE, Buffer.from("synthetic photo")]);
}
