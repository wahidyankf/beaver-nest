// @vitest-environment happy-dom
//
// Unit coverage for the rolled-back-slot fallback in
// `js/family_chat/transport.js`: a slot that predates photos refuses any
// document naming attachmentIds, and the transport switches to the
// attachment-free document instead of failing the send.

import { describe, expect, it, vi } from "vitest";
import {
  discardFamilyChatAttachment,
  initRoom,
  uploadFamilyChatAttachment,
} from "../../../js/family_chat.js";
import { createRealTransport } from "../../../js/family_chat/transport.js";

// A server attachment id is 32 characters long.
const ID_LENGTH = 32;

interface FakeResponse {
  readonly data?: Readonly<Record<string, unknown>>;
  readonly errors?: readonly Readonly<{
    message: string;
    extensions?: Readonly<{ code: string }>;
  }>[];
}

function isFailure(
  value: FakeResponse | Readonly<Error>,
): value is Readonly<Error> {
  return value instanceof Error;
}

function transportWith(
  responses: readonly (FakeResponse | Readonly<Error>)[],
): {
  transport: ReturnType<typeof createRealTransport>;
  documents: string[];
} {
  const documents: string[] = [];
  const transport = createRealTransport("ruang-keluarga", {
    request: async (document: string) => {
      const next = responses[documents.length] ?? { data: {} };
      documents.push(document);
      return isFailure(next) ? Promise.reject(next) : Promise.resolve(next);
    },
  });
  return { documents, transport };
}

const OLD_SLOT_REFUSAL: FakeResponse = {
  errors: [
    { message: "FamilyChatMessage has no field attachmentIds" },
    { message: "sendFamilyChatMessage has no argument attachmentIds" },
  ],
};

describe("createRealTransport: rolled-back slot", () => {
  it("resends a text message with the attachment-free document", async () => {
    const { transport, documents } = transportWith([
      OLD_SLOT_REFUSAL,
      { data: { sendFamilyChatMessage: { id: "7" } } },
    ]);

    const result = await transport({
      body: "still here",
      clientMessageId: "client-1",
    });

    const attempts = 2;
    expect(result).toEqual({ message: { id: "7" }, ok: true });
    expect(documents).toHaveLength(attempts);
    expect(documents[0]).toContain("attachmentIds");
    expect(documents[1]).not.toContain("attachmentIds");
  });

  it("fails a photo message terminally instead of sending it text-only", async () => {
    const { transport, documents } = transportWith([OLD_SLOT_REFUSAL]);

    const result = await transport({
      attachmentIds: ["a".repeat(ID_LENGTH)],
      body: "",
      clientMessageId: "client-2",
    });

    expect(result).toEqual({ ok: false, retryable: false });
    expect(documents).toHaveLength(1);
  });

  it("reports a retryable failure when the stripped resend also fails", async () => {
    const { transport } = transportWith([OLD_SLOT_REFUSAL, new Error("down")]);

    const result = await transport({
      body: "still here",
      clientMessageId: "client-3",
    });

    expect(result).toEqual({ ok: false, retryable: true });
  });
});

describe("initRoom off the family chat route", () => {
  it("builds no room when the page has no family chat room", async () => {
    document.body.innerHTML = "<main><p>Another page</p></main>";

    await expect(initRoom("/family-chat/ruang-keluarga")).resolves.toBeNull();
  });
});

describe("the default photo endpoints", () => {
  it("uploads a photo as multipart with the CSRF header", async () => {
    document.head.innerHTML = `<meta name="csrf-token" content="tok">`;
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ init, url });
      return {
        json: async () => ({ id: "a".repeat(ID_LENGTH) }),
        ok: true,
      };
    });
    const file = new File(["x"], "photo.png", { type: "image/png" });

    await expect(uploadFamilyChatAttachment(file)).resolves.toEqual({
      id: "a".repeat(ID_LENGTH),
    });
    expect(calls[0]?.url).toBe("/family-chat/attachments");
    expect(calls[0]?.init.method).toBe("POST");
    vi.unstubAllGlobals();
  });

  it("fails the upload when the server refuses it", async () => {
    vi.stubGlobal("fetch", async () => ({
      json: async () => ({}),
      ok: false,
    }));
    const file = new File(["x"], "photo.png", { type: "image/png" });
    await expect(uploadFamilyChatAttachment(file)).rejects.toThrow(
      "photo upload failed",
    );
    vi.unstubAllGlobals();
  });

  it("fails the upload when the server answers without an attachment id", async () => {
    vi.stubGlobal("fetch", async () => ({
      json: async () => ({ name: "photo.png" }),
      ok: true,
    }));
    const file = new File(["x"], "photo.png", { type: "image/png" });
    await expect(uploadFamilyChatAttachment(file)).rejects.toThrow(
      "photo upload failed",
    );
    vi.unstubAllGlobals();
  });

  it("discards a pending photo by id", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ init, url });
      return { ok: true };
    });

    await discardFamilyChatAttachment("b".repeat(ID_LENGTH));

    expect(calls[0]?.url).toBe(
      `/family-chat/attachments/${"b".repeat(ID_LENGTH)}`,
    );
    expect(calls[0]?.init.method).toBe("DELETE");
    vi.unstubAllGlobals();
  });
});
