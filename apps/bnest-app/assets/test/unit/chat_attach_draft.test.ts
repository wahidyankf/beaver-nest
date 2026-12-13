// Unit coverage for `createAttachDraft` (`js/chat_attach_draft.js`): the
// browser-side pending photo draft Family Chat sends from. The upload
// and discard are injected doubles; the sniff reads real bytes.

import { describe, expect, it } from "vitest";
import { createAttachDraft } from "../../js/chat_attach_draft.js";

// One-by-one real PNG, so junk that only starts with the PNG signature is
// told apart from a photo the bytes can actually open.
const PNG = [
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 120,
  156, 99, 248, 207, 192, 0, 0, 3, 1, 1, 0, 201, 254, 146, 239, 0, 0, 0, 0, 73,
  69, 78, 68, 174, 66, 96, 130,
];

function png(name: string): File {
  return new File([new Uint8Array(PNG)], name, { type: "image/png" });
}

type DraftWithResult = {
  draft: ReturnType<typeof createAttachDraft>;
  discarded: string[];
};

function draftWith(
  upload: (file: File) => Promise<{ id: string }>,
): DraftWithResult {
  const discarded: string[] = [];
  const draft = createAttachDraft({
    upload,
    discard: (id: string) => {
      discarded.push(id);
      return Promise.resolve();
    },
    createObjectURL: () => "blob:preview",
    revokeObjectURL: () => {},
  });
  return { draft, discarded };
}

// Let the injected uploader's promise land on the item.
async function settled(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("createAttachDraft", () => {
  it("accepts a PNG by its bytes and records the server id", async () => {
    const { draft } = draftWith(() => Promise.resolve({ id: "a".repeat(32) }));
    const { refusals } = await draft.add([png("a.png")]);
    await settled();
    expect(refusals).toEqual([]);
    expect(draft.items()).toHaveLength(1);
    expect(draft.items()[0]?.status).toBe("ready");
    expect(draft.readyIds()).toEqual(["a".repeat(32)]);
    expect(draft.hasUnready()).toBe(false);
  });

  it("refuses a non-photo by its bytes and keeps no item", async () => {
    const { draft } = draftWith(() => Promise.resolve({ id: "a".repeat(32) }));
    const { refusals } = await draft.add([
      new File(["hello"], "notes.txt", { type: "text/plain" }),
    ]);
    expect(refusals).toEqual([
      "Only PNG, JPEG, GIF or WebP photos can be attached.",
    ]);
    expect(draft.items()).toEqual([]);
  });

  it("refuses corrupt bytes that only start with the PNG signature", async () => {
    const { draft } = draftWith(() => Promise.resolve({ id: "a".repeat(32) }));
    const corrupt = new File(
      [
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        "junk-bytes-not-a-png",
      ],
      "fake.png",
      { type: "image/png" },
    );
    const { refusals } = await draft.add([corrupt]);
    expect(refusals).toEqual([
      "Only PNG, JPEG, GIF or WebP photos can be attached.",
    ]);
    expect(draft.items()).toEqual([]);
  });
});

describe("createAttachDraft: the limit", () => {
  it("keeps the first four of a larger pick and refuses the rest", async () => {
    const { draft } = draftWith(() => Promise.resolve({ id: "a".repeat(32) }));
    await draft.add([png("kept.png")]);
    const { refusals } = await draft.add([
      png("2.png"),
      png("3.png"),
      png("4.png"),
      png("5.png"),
      png("6.png"),
      png("7.png"),
    ]);
    expect(draft.items()).toHaveLength(4);
    expect(draft.items().map((item) => item.file.name)).toEqual([
      "kept.png",
      "2.png",
      "3.png",
      "4.png",
    ]);
    expect(refusals).toEqual([
      "You can attach up to 4 photos.",
      "You can attach up to 4 photos.",
      "You can attach up to 4 photos.",
    ]);
  });

  it("refuses a fifth photo", async () => {
    const { draft } = draftWith(() => Promise.resolve({ id: "a".repeat(32) }));
    await draft.add([png("1.png"), png("2.png"), png("3.png"), png("4.png")]);
    const { refusals } = await draft.add([png("5.png")]);
    expect(refusals).toEqual(["You can attach up to 4 photos."]);
    expect(draft.items()).toHaveLength(4);
  });
});

describe("createAttachDraft: retry and removal", () => {
  it("keeps a failed upload on the draft and retries it from its file", async () => {
    let fail = true;
    const { draft } = draftWith(() =>
      fail
        ? Promise.reject(new Error("down"))
        : Promise.resolve({ id: "b".repeat(32) }),
    );
    await draft.add([png("a.png")]);
    await settled();
    expect(draft.items()[0]?.status).toBe("failed");
    expect(draft.hasUnready()).toBe(true);

    fail = false;
    expect(draft.retry(draft.items()[0]?.key ?? "")).toBe(true);
    await settled();
    expect(draft.items()[0]?.status).toBe("ready");
    expect(draft.readyIds()).toEqual(["b".repeat(32)]);
  });

  it("discards the server copy when a ready photo is removed", async () => {
    const { draft, discarded } = draftWith(() =>
      Promise.resolve({
        id: "c".repeat(32),
      }),
    );
    await draft.add([png("a.png")]);
    await settled();
    const key = draft.items()[0]?.key ?? "";
    expect(draft.remove(key)).toBe(true);
    expect(draft.items()).toEqual([]);
    expect(discarded).toEqual(["c".repeat(32)]);
  });
});
