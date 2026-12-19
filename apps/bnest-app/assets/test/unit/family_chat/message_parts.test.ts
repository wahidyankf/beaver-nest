// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for the parts of a rendered message: which message an event belongs to, the Markdown
// body the server sent, and the photos of a pending message.

import { afterEach, describe, expect, it, vi } from "vitest";
import { committedBodyNode } from "../../../js/family_chat/message_body.js";
import { photosNode } from "../../../js/family_chat/message_photos.js";
import { messageElementFrom } from "../../../js/family_chat/message_target.js";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("messageElementFrom", () => {
  it("finds no message for a target that is not an element", () => {
    expect(messageElementFrom(document.createTextNode("text"))).toBeNull();
    expect(messageElementFrom(null)).toBeNull();
  });
});

describe("committedBodyNode: Markdown it refuses", () => {
  it("shows the text when the Markdown is bare text rather than its root element", () => {
    const body = committedBodyNode({ body: "plain", bodyHtml: "plain text" });

    expect(body.dataset["bodyFormat"]).not.toBe("markdown");
    expect(body.textContent).toBe("plain");
  });
  it("shows the text when an attribute holds a javascript: address", () => {
    const body = committedBodyNode({
      body: "plain",
      bodyHtml:
        '<div class="markdown-body"><p><span title=" javascript:alert(1)">x</span></p></div>',
    });

    expect(body.dataset["bodyFormat"]).not.toBe("markdown");
    expect(body.textContent).toBe("plain");
  });
});

describe("photosNode: a pending message's photos", () => {
  it("uses the upload's own preview first", () => {
    const strip = photosNode(
      {
        attachments: [{ id: "a", previewUrl: "blob:preview" }],
        body: "",
        clientMessageId: "client-1",
      },
      true,
    );

    expect(strip?.querySelector("img")?.getAttribute("src")).toBe(
      "blob:preview",
    );
  });
  it("falls back to the owner's preview route without a blob", () => {
    const strip = photosNode(
      { attachments: [{ id: "a" }], body: "", clientMessageId: "client-1" },
      true,
    );

    expect(strip?.querySelector("img")?.getAttribute("src")).toBe(
      "/family-chat/attachments/a",
    );
  });
  it("falls back to the owner's preview route when the window cannot make a blob address", () => {
    vi.stubGlobal("URL", {});
    const strip = photosNode(
      {
        attachments: [{ blob: new Blob(["x"]), id: "a" }],
        body: "",
        clientMessageId: "client-1",
      },
      true,
    );

    expect(strip?.querySelector("img")?.getAttribute("src")).toBe(
      "/family-chat/attachments/a",
    );
  });
  it("shows nothing for a photo with no address at all", () => {
    expect(
      photosNode(
        { attachments: [{}], body: "", clientMessageId: "client-1" },
        true,
      ),
    ).toBeNull();
  });
});
