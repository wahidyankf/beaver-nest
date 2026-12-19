// Photo bytes for the Codex attachment scenarios: a real one-by-one PNG, so
// the server's structural check accepts them as a photo a decoder can open.

// The eight PNG signature bytes: 0x89, "PNG", CR LF, SUB, LF.
export const PNG_SIGNATURE = Buffer.from("\u0089PNG\r\n\u001A\n", "latin1");

export function photoBytes(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
    "base64",
  );
}

export function corruptPhotoBytes(): Buffer {
  return Buffer.concat([PNG_SIGNATURE, Buffer.from("junk-bytes-not-a-png")]);
}
