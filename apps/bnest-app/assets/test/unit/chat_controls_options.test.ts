// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/chat_controls.js` (ADR 005, decisions 2 to 4): the options panel, the Clear chat
// confirmation and its focus, Escape, and the raw or rendered view of a visitor message. The listeners are delegated on
// the document, so they are installed once and each test rebuilds only the page markup.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CODEX_PAGE,
  click,
  el,
  installChatControlsOnce,
  pressKey,
} from "./chat_controls_support";

beforeAll(() => {
  installChatControlsOnce();
});

describe("installChatControls: options panel, opening and taps", () => {
  beforeAll(() => {
    installChatControlsOnce();
  });
  afterAll(() => {
    document.body.innerHTML = "";
  });
  beforeEach(() => {
    document.body.innerHTML = CODEX_PAGE;
  });
  describe("options panel: opening and taps", () => {
    it("opens and closes the panel and keeps aria-expanded in step", () => {
      click("[data-role='chat-options-toggle']");
      expect(
        el("[data-role='chat-options']").classList.contains("is-open"),
      ).toBe(true);
      expect(
        el("[data-role='chat-options-toggle']").getAttribute("aria-expanded"),
      ).toBe("true");

      click("[data-role='chat-options-toggle']");
      expect(
        el("[data-role='chat-options']").classList.contains("is-open"),
      ).toBe(false);
      expect(
        el("[data-role='chat-options-toggle']").getAttribute("aria-expanded"),
      ).toBe("false");
    });
    it("a tap outside the open panel closes it", () => {
      click("[data-role='chat-options-toggle']");
      document.body.insertAdjacentHTML(
        "beforeend",
        "<p data-role='conversation'>Conversation</p>",
      );
      click("[data-role='conversation']");

      expect(
        el("[data-role='chat-options']").classList.contains("is-open"),
      ).toBe(false);
      expect(
        el("[data-role='chat-options-toggle']").getAttribute("aria-expanded"),
      ).toBe("false");
    });
  });
});

describe("installChatControls: options panel, taps inside and Escape", () => {
  beforeAll(() => {
    installChatControlsOnce();
  });
  afterAll(() => {
    document.body.innerHTML = "";
  });
  beforeEach(() => {
    document.body.innerHTML = CODEX_PAGE;
  });
  describe("options panel: taps inside and Escape from the message box", () => {
    it("a tap inside the open panel leaves it open", () => {
      click("[data-role='chat-options-toggle']");
      click("[data-role='chat-options'] p");

      expect(
        el("[data-role='chat-options']").classList.contains("is-open"),
      ).toBe(true);
    });
    it("Escape from the message box closes the panel and leaves focus in the message box", () => {
      click("[data-role='chat-options-toggle']");
      const box = document.createElement("textarea");
      box.dataset["role"] = "chat-composer";
      document.body.append(box);
      box.focus();
      pressKey("[data-role='chat-composer']", "Escape");

      expect(
        el("[data-role='chat-options']").classList.contains("is-open"),
      ).toBe(false);
      expect(document.activeElement).toBe(box);
    });
  });
});

describe("installChatControls: options panel, Escape", () => {
  beforeAll(() => {
    installChatControlsOnce();
  });
  afterAll(() => {
    document.body.innerHTML = "";
  });
  beforeEach(() => {
    document.body.innerHTML = CODEX_PAGE;
  });
  describe("options panel: Escape", () => {
    it("Escape closes an open panel, returns focus to its toggle, and stops the default", () => {
      click("[data-role='chat-options-toggle']");
      const escape = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Escape",
      });
      el("[data-role='chat-options-toggle']").dispatchEvent(escape);

      expect(
        el("[data-role='chat-options']").classList.contains("is-open"),
      ).toBe(false);
      expect(escape.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(
        el("[data-role='chat-options-toggle']"),
      );
    });
    it("Escape does nothing when the panel is already closed", () => {
      const escape = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Escape",
      });
      el("[data-role='chat-options-toggle']").dispatchEvent(escape);

      expect(escape.defaultPrevented).toBe(false);
    });
  });
});

describe("installChatControls: Clear chat confirmation, opening and answering", () => {
  beforeAll(() => {
    installChatControlsOnce();
  });
  afterAll(() => {
    document.body.innerHTML = "";
  });
  beforeEach(() => {
    document.body.innerHTML = CODEX_PAGE;
  });
  describe("Clear chat confirmation: opening and answering", () => {
    it("opens the confirmation and moves focus to Cancel, the safe choice", () => {
      click("[data-role='clear-chat']");

      expect(el("[data-role='clear-chat-confirm']").hidden).toBe(false);
      expect(el("[data-role='clear-chat']").getAttribute("aria-expanded")).toBe(
        "true",
      );
      expect(document.activeElement).toBe(
        el("[data-role='clear-chat-cancel']"),
      );
    });
    it("Cancel closes the confirmation and returns focus to the Clear chat button", () => {
      click("[data-role='clear-chat']");
      click("[data-role='clear-chat-cancel']");

      expect(el("[data-role='clear-chat-confirm']").hidden).toBe(true);
      expect(el("[data-role='clear-chat']").getAttribute("aria-expanded")).toBe(
        "false",
      );
      expect(document.activeElement).toBe(el("[data-role='clear-chat']"));
    });
    it("Yes, delete closes the confirmation so the LiveView clear event can run", () => {
      click("[data-role='clear-chat']");
      click("[data-role='clear-chat-yes']");

      expect(el("[data-role='clear-chat-confirm']").hidden).toBe(true);
    });
  });
});

describe("installChatControls: Clear chat confirmation, Escape and other keys", () => {
  beforeAll(() => {
    installChatControlsOnce();
  });
  afterAll(() => {
    document.body.innerHTML = "";
  });
  beforeEach(() => {
    document.body.innerHTML = CODEX_PAGE;
  });
  describe("Clear chat confirmation: Escape and other keys", () => {
    it("Escape closes an open confirmation, keeps the conversation, and stops the default", () => {
      click("[data-role='clear-chat']");
      el("[data-role='clear-chat-cancel']").focus();

      const escape = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Escape",
      });
      el("[data-role='clear-chat-cancel']").dispatchEvent(escape);

      expect(el("[data-role='clear-chat-confirm']").hidden).toBe(true);
      expect(escape.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(el("[data-role='clear-chat']"));
    });
    it("Escape does nothing when the confirmation is already closed", () => {
      const escape = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Escape",
      });
      el("[data-role='clear-chat']").dispatchEvent(escape);

      expect(el("[data-role='clear-chat-confirm']").hidden).toBe(true);
      expect(escape.defaultPrevented).toBe(false);
    });
    it("other keys leave an open confirmation open", () => {
      click("[data-role='clear-chat']");
      pressKey("[data-role='clear-chat-cancel']", "Enter");

      expect(el("[data-role='clear-chat-confirm']").hidden).toBe(false);
    });
  });
});
