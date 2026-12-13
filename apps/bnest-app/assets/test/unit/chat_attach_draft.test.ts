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

type TimerHooks = {
  setTimer: (fn: () => void, delayMs: number) => unknown;
  clearTimer: (handle: unknown) => void;
};

function draftWith(
  upload: (file: File) => Promise<{ id: string }>,
  timers?: TimerHooks,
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
    ...(timers ? timers : {}),
  });
  return { draft, discarded };
}

// Manual timers: the unit layer is hermetic, so the bounded-wait test
// fires the timeout by hand instead of waiting on a real clock.
function manualTimers(): TimerHooks & { fireAll: () => void } {
  const pending = new Map<number, () => void>();
  let sequence = 0;
  return {
    setTimer: (fn: () => void) => {
      sequence += 1;
      pending.set(sequence, fn);
      return sequence;
    },
    clearTimer: (handle: unknown) => {
      if (typeof handle === "number") pending.delete(handle);
    },
    fireAll: () => {
      const due = [...pending.values()];
      pending.clear();
      due.forEach((fn) => fn());
    },
  };
}

// Let the injected uploader's promise land on the item.
async function settled(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
};

const noop: () => void = () => {};

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = noop;
  let reject: (error: unknown) => void = noop;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** The key of the draft's only item; a draft with no item fails the scenario. */
function firstKey(draft: ReturnType<typeof draftWith>["draft"]): string {
  const [item] = draft.items();
  if (!item) throw new Error("the draft holds no item");
  return item.key;
}

/** An upload the server refuses: the draft keeps the photo and its failed status. */
function failingUpload(): Promise<{ id: string }> {
  return Promise.reject(new Error("down"));
}

/** An upload the server accepts, answering with the photo's id. */
function succeedingUpload(): Promise<{ id: string }> {
  return Promise.resolve({ id: "b".repeat(32) });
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
    let upload: () => Promise<{ id: string }> = failingUpload;
    const { draft } = draftWith(() => upload());
    await draft.add([png("a.png")]);
    await settled();
    expect(draft.items()[0]?.status).toBe("failed");
    expect(draft.hasUnready()).toBe(true);

    upload = succeedingUpload;
    expect(draft.retry(firstKey(draft))).toBe(true);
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
    const key = firstKey(draft);
    expect(draft.remove(key)).toBe(true);
    expect(draft.items()).toEqual([]);
    expect(discarded).toEqual(["c".repeat(32)]);
  });
});

// The send path waits on this: Send while an upload is still in flight
// must finish queued with the photo once the upload lands, cover a photo
// picked during the wait, settle (not hang) on failure, and stay bounded
// by a timeout so a hung upload never hangs Send.
describe("createAttachDraft: waiting for uploads to settle", () => {
  it("resolves ready once an in-flight upload completes", async () => {
    const upload = deferred<{ id: string }>();
    const { draft } = draftWith(() => upload.promise);
    await draft.add([png("a.png")]);
    expect(draft.items()[0]?.status).toBe("uploading");

    const waiting = draft.waitForUploadsToSettle();
    upload.resolve({ id: "a".repeat(32) });

    await expect(waiting).resolves.toBe("ready");
    expect(draft.readyIds()).toEqual(["a".repeat(32)]);
  });

  it("covers a photo picked while waiting", async () => {
    const uploads: Deferred<{ id: string }>[] = [];
    const { draft } = draftWith(() => {
      const next = deferred<{ id: string }>();
      uploads.push(next);
      return next.promise;
    });
    await draft.add([png("1.png")]);
    const waiting = draft.waitForUploadsToSettle();

    await draft.add([png("2.png")]);
    uploads[0]?.resolve({ id: "a".repeat(32) });
    await settled();
    expect(draft.items()[1]?.status).toBe("uploading");

    uploads[1]?.resolve({ id: "b".repeat(32) });
    await expect(waiting).resolves.toBe("ready");
    expect(draft.readyIds()).toEqual(["a".repeat(32), "b".repeat(32)]);
  });
});

describe("createAttachDraft: waiting for uploads to settle, failure", () => {
  it("settles as failed when an upload fails, without hanging", async () => {
    const upload = deferred<{ id: string }>();
    const { draft } = draftWith(() => upload.promise);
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
      () => new Promise<{ id: string }>(() => {}),
      timers,
    );
    await draft.add([png("a.png")]);

    const waiting = draft.waitForUploadsToSettle(30_000);
    timers.fireAll();

    await expect(waiting).resolves.toBe("timeout");
    expect(draft.items()[0]?.status).toBe("uploading");
  });

  it("is ready at once when nothing is uploading", async () => {
    const { draft } = draftWith(() => Promise.resolve({ id: "a".repeat(32) }));
    await expect(draft.waitForUploadsToSettle()).resolves.toBe("ready");
    await draft.add([png("a.png")]);
    await settled();
    await expect(draft.waitForUploadsToSettle()).resolves.toBe("ready");
  });
});
