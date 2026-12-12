// Photo bytes for the Codex attachment scenarios: a real one-by-one PNG, so
// the server's structural check accepts them as a photo a decoder can open.

export const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

export function photoBytes(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
    "base64",
  );
}

export function corruptPhotoBytes(): Buffer {
  return Buffer.concat([PNG_SIGNATURE, Buffer.from("junk-bytes-not-a-png")]);
}
