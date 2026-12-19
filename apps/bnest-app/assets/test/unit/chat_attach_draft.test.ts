// Unit coverage for `createAttachDraft` (`js/chat_attach_draft.js`): the
// browser-side pending photo draft Family Chat sends from. The upload
// and discard are injected doubles; the sniff reads real bytes.

import { describe, expect, it } from "vitest";
import { createAttachDraft } from "../../js/chat_attach_draft.js";

// One-by-one real PNG, so junk that only starts with the PNG signature is
// told apart from a photo the bytes can actually open.
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
  ),
  (char) => char.codePointAt(0) ?? 0,
);

// A PNG file opens with an eight-byte signature.
const PNG_SIGNATURE_BYTES = 8;

// A server attachment id is 32 characters long.
const ID_LENGTH = 32;

// A draft holds at most four photos.
const MAX_PHOTOS = 4;

function png(name: string): File {
  return new File([new Uint8Array(PNG)], name, { type: "image/png" });
}

interface DraftWithResult {
  draft: ReturnType<typeof createAttachDraft>;
  discarded: string[];
}

interface TimerHooks {
  setTimer: (fn: () => void, delayMs: number) => unknown;
  clearTimer: (handle: unknown) => void;
}

function draftWith(
  upload: (file: File) => Promise<{ id: string }>,
  timers?: TimerHooks,
): DraftWithResult {
  const discarded: string[] = [];
  const draft = createAttachDraft({
    createObjectURL: () => "blob:preview",
    discard: async (id: string) => {
      discarded.push(id);
    },
    revokeObjectURL: () => {
      // The double records nothing.
    },
    upload,
    ...timers,
  });
  return { discarded, draft };
}

// Manual timers: the unit layer is hermetic, so the bounded-wait test
// fires the timeout by hand instead of waiting on a real clock.
function manualTimers(): TimerHooks & { fireAll: () => void } {
  const pending = new Map<number, () => void>();
  let sequence = 0;
  return {
    clearTimer: (handle: unknown) => {
      if (typeof handle === "number") {
        pending.delete(handle);
      }
    },
    fireAll: () => {
      const due = [...pending.values()];
      pending.clear();
      for (const fn of due) {
        fn();
      }
    },
    setTimer: (fn: () => void) => {
      sequence += 1;
      pending.set(sequence, fn);
      return sequence;
    },
  };
}

// Let the injected uploader's promise land on the item.
async function settled(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

const noop: () => void = () => {
  // Does nothing.
};

function deferred<T>(): Deferred<T> {
  const settlers: Pick<Deferred<T>, "reject" | "resolve"> = {
    reject: noop,
    resolve: noop,
  };
  const promise = new Promise<T>((resolve, reject) => {
    settlers.resolve = resolve;
    settlers.reject = reject;
  });
  return { promise, reject: settlers.reject, resolve: settlers.resolve };
}

/**
 * The key of the draft's only item; a draft with no item fails the scenario.
 *
 * @param {object} draft - The attachment draft.
 * @returns {string} The key of its only item.
 */
function firstKey(
  draft: Readonly<ReturnType<typeof draftWith>["draft"]>,
): string {
  const [item] = draft.items();
  if (!item) {
    throw new Error("the draft holds no item");
  }
  return item.key;
}

/** An upload the server refuses: the draft keeps the photo and its failed status. */
async function failingUpload(): Promise<{ id: string }> {
  throw new Error("down");
}

/**
 * An upload the server accepts, answering with the photo's id.
 *
 * @returns {Promise<{ id: string }>} The server's answer, with the photo id.
 */
async function succeedingUpload(): Promise<{ id: string }> {
  return { id: "b".repeat(ID_LENGTH) };
}

describe("createAttachDraft", () => {
  it("accepts a PNG by its bytes and records the server id", async () => {
    const { draft } = draftWith(async () => ({ id: "a".repeat(ID_LENGTH) }));
    const { refusals } = await draft.add([png("a.png")]);
    await settled();
    expect(refusals).toEqual([]);
    expect(draft.items()).toHaveLength(1);
    expect(draft.items()[0]?.status).toBe("ready");
    expect(draft.readyIds()).toEqual(["a".repeat(ID_LENGTH)]);
    expect(draft.hasUnready()).toBe(false);
  });

  it("refuses a non-photo by its bytes and keeps no item", async () => {
    const { draft } = draftWith(async () => ({ id: "a".repeat(ID_LENGTH) }));
    const { refusals } = await draft.add([
      new File(["hello"], "notes.txt", { type: "text/plain" }),
    ]);
    expect(refusals).toEqual([
      "Only PNG, JPEG, GIF or WebP photos can be attached.",
    ]);
    expect(draft.items()).toEqual([]);
  });

  it("refuses corrupt bytes that only start with the PNG signature", async () => {
    const { draft } = draftWith(async () => ({ id: "a".repeat(ID_LENGTH) }));
    const corrupt = new File(
      [PNG.slice(0, PNG_SIGNATURE_BYTES), "junk-bytes-not-a-png"],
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
    const { draft } = draftWith(async () => ({ id: "a".repeat(ID_LENGTH) }));
    await draft.add([png("kept.png")]);
    const { refusals } = await draft.add([
      png("2.png"),
      png("3.png"),
      png("4.png"),
      png("5.png"),
      png("6.png"),
      png("7.png"),
    ]);
    expect(draft.items()).toHaveLength(MAX_PHOTOS);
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
    const { draft } = draftWith(async () => ({ id: "a".repeat(ID_LENGTH) }));
    await draft.add([png("1.png"), png("2.png"), png("3.png"), png("4.png")]);
    const { refusals } = await draft.add([png("5.png")]);
    expect(refusals).toEqual(["You can attach up to 4 photos."]);
    expect(draft.items()).toHaveLength(MAX_PHOTOS);
  });
});

describe("createAttachDraft: retry and removal", () => {
  it("keeps a failed upload on the draft and retries it from its file", async () => {
    let upload: () => Promise<{ id: string }> = failingUpload;
    const { draft } = draftWith(async () => upload());
    await draft.add([png("a.png")]);
    await settled();
    expect(draft.items()[0]?.status).toBe("failed");
    expect(draft.hasUnready()).toBe(true);

    upload = succeedingUpload;
    expect(draft.retry(firstKey(draft))).toBe(true);
    await settled();
    expect(draft.items()[0]?.status).toBe("ready");
    expect(draft.readyIds()).toEqual(["b".repeat(ID_LENGTH)]);
  });

  it("discards the server copy when a ready photo is removed", async () => {
    const { draft, discarded } = draftWith(async () => ({
      id: "c".repeat(ID_LENGTH),
    }));
    await draft.add([png("a.png")]);
    await settled();
    const key = firstKey(draft);
    expect(draft.remove(key)).toBe(true);
    expect(draft.items()).toEqual([]);
    expect(discarded).toEqual(["c".repeat(ID_LENGTH)]);
  });
});

// The send path waits on this: Send while an upload is still in flight
// must finish queued with the photo once the upload lands, cover a photo
// picked during the wait, settle (not hang) on failure, and stay bounded
// by a timeout so a hung upload never hangs Send.
describe("createAttachDraft: waiting for uploads to settle", () => {
  it("resolves ready once an in-flight upload completes", async () => {
    const upload = deferred<{ id: string }>();
    const { draft } = draftWith(async () => upload.promise);
    await draft.add([png("a.png")]);
    expect(draft.items()[0]?.status).toBe("uploading");

    const waiting = draft.waitForUploadsToSettle();
    upload.resolve({ id: "a".repeat(ID_LENGTH) });

    await expect(waiting).resolves.toBe("ready");
    expect(draft.readyIds()).toEqual(["a".repeat(ID_LENGTH)]);
  });

  it("covers a photo picked while waiting", async () => {
    const uploads: Deferred<{ id: string }>[] = [];
    const { draft } = draftWith(async () => {
      const next = deferred<{ id: string }>();
      uploads.push(next);
      return next.promise;
    });
    await draft.add([png("1.png")]);
    const waiting = draft.waitForUploadsToSettle();

    await draft.add([png("2.png")]);
    uploads[0]?.resolve({ id: "a".repeat(ID_LENGTH) });
    await settled();
    expect(draft.items()[1]?.status).toBe("uploading");

    uploads[1]?.resolve({ id: "b".repeat(ID_LENGTH) });
    await expect(waiting).resolves.toBe("ready");
    expect(draft.readyIds()).toEqual([
      "a".repeat(ID_LENGTH),
      "b".repeat(ID_LENGTH),
    ]);
  });
});

describe("createAttachDraft: waiting for uploads to settle, failure", () => {
  it("settles as failed when an upload fails, without hanging", async () => {
    const upload = deferred<{ id: string }>();
    const { draft } = draftWith(async () => upload.promise);
    await draft.add([png("a.png")]);
    const waiting = draft.waitForUploadsToSettle();

    upload.reject(new Error("down"));

    await expect(waiting).resolves.toBe("failed");
    expect(draft.items()[0]?.status).toBe("failed");
    expect(draft.hasUnready()).toBe(true);
  });

  it("times out bounded while an upload never settles", async () => {
    const timers = manualTimers();
    const { draft } = draftWith(
      async () =>
        new Promise<{ id: string }>(() => {
          // Never settles, so the call stays pending.
        }),
      timers,
    );
    await draft.add([png("a.png")]);

    const uploadWaitMs = 30_000;
    const waiting = draft.waitForUploadsToSettle(uploadWaitMs);
    timers.fireAll();

    await expect(waiting).resolves.toBe("timeout");
    expect(draft.items()[0]?.status).toBe("uploading");
  });

  it("is ready at once when nothing is uploading", async () => {
    const { draft } = draftWith(async () => ({ id: "a".repeat(ID_LENGTH) }));
    await expect(draft.waitForUploadsToSettle()).resolves.toBe("ready");
    await draft.add([png("a.png")]);
    await settled();
    await expect(draft.waitForUploadsToSettle()).resolves.toBe("ready");
  });
});
