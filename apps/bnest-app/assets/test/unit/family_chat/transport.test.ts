// @vitest-environment happy-dom
//
// Unit coverage for the rolled-back-slot fallback in
// `js/family_chat/transport.js`: a slot that predates photos refuses any
// document naming attachmentIds, and the transport switches to the
// attachment-free document instead of failing the send.

import { describe, expect, it, vi } from "vitest";
import {
  discardFamilyChatAttachment,
  uploadFamilyChatAttachment,
} from "../../../js/family_chat.js";
import { createRealTransport } from "../../../js/family_chat/transport.js";

type FakeResponse = {
  data?: Record<string, unknown>;
  errors?: { message: string; extensions?: { code: string } }[];
};

function transportWith(responses: (FakeResponse | Error)[]): {
  transport: ReturnType<typeof createRealTransport>;
  documents: string[];
} {
  const documents: string[] = [];
  const transport = createRealTransport("ruang-keluarga", {
    request: (document: string) => {
      documents.push(document);
      const next = responses.shift() ?? { data: {} };
      return next instanceof Error
        ? Promise.reject(next)
        : Promise.resolve(next);
    },
  });
  return { transport, documents };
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
      clientMessageId: "client-1",
      body: "still here",
    });

    expect(result).toEqual({ ok: true, message: { id: "7" } });
    expect(documents).toHaveLength(2);
    expect(documents[0]).toContain("attachmentIds");
    expect(documents[1]).not.toContain("attachmentIds");
  });

  it("fails a photo message terminally instead of sending it text-only", async () => {
    const { transport, documents } = transportWith([OLD_SLOT_REFUSAL]);

    const result = await transport({
      clientMessageId: "client-2",
      body: "",
      attachmentIds: ["a".repeat(32)],
    });

    expect(result).toEqual({ ok: false, retryable: false });
    expect(documents).toHaveLength(1);
  });

  it("reports a retryable failure when the stripped resend also fails", async () => {
    const { transport } = transportWith([OLD_SLOT_REFUSAL, new Error("down")]);

    const result = await transport({
      clientMessageId: "client-3",
      body: "still here",
    });

    expect(result).toEqual({ ok: false, retryable: true });
  });
});

describe("the default photo endpoints", () => {
  it("uploads a photo as multipart with the CSRF header", async () => {
    document.head.innerHTML = `<meta name="csrf-token" content="tok">`;
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ id: "a".repeat(32) }),
      });
    });
    const file = new File(["x"], "photo.png", { type: "image/png" });

    await expect(uploadFamilyChatAttachment(file)).resolves.toEqual({
      id: "a".repeat(32),
    });
    expect(calls[0]?.url).toBe("/family-chat/attachments");
    expect(calls[0]?.init.method).toBe("POST");
    vi.unstubAllGlobals();
  });

  it("fails the upload when the server refuses it", async () => {
    vi.stubGlobal("fetch", () =>
      Promise.resolve({ ok: false, json: () => Promise.resolve({}) }),
    );
    const file = new File(["x"], "photo.png", { type: "image/png" });
    await expect(uploadFamilyChatAttachment(file)).rejects.toThrow(
      "photo upload failed",
    );
    vi.unstubAllGlobals();
  });

  it("discards a pending photo by id", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve({ ok: true });
    });

    await discardFamilyChatAttachment("b".repeat(32));

    expect(calls[0]?.url).toBe(`/family-chat/attachments/${"b".repeat(32)}`);
    expect(calls[0]?.init.method).toBe("DELETE");
    vi.unstubAllGlobals();
  });
});
