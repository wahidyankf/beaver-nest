// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/chat_controls.js` (ADR 005, decisions 2 to 4): the options panel, the Clear chat
// confirmation and its focus, Escape, and the raw or rendered view of a visitor message. The listeners are delegated on
// the document, so they are installed once and each test rebuilds only the page markup.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { keepOptionsState } from "../../js/chat_controls.js";
import {
  CODEX_PAGE,
  click,
  el,
  installChatControlsOnce,
  patched,
} from "./chat_controls_support";

beforeAll(() => {
  installChatControlsOnce();
});

describe("installChatControls: the raw or rendered view", () => {
  beforeAll(() => {
    installChatControlsOnce();
  });
  afterAll(() => {
    document.body.innerHTML = "";
  });
  beforeEach(() => {
    document.body.innerHTML = CODEX_PAGE;
  });
  describe("raw or rendered view of a visitor message", () => {
    it("switches a Markdown message to its raw text and back", () => {
      const message = el("[data-role='own-message']");

      click("[data-role='raw-toggle']");
      expect(message.dataset["view"]).toBe("raw");

      click("[data-role='raw-toggle']");
      expect(message.dataset["view"]).toBe("rendered");
    });

    it("toggles only the message that owns the pressed button", () => {
      document.body.insertAdjacentHTML(
        "beforeend",
        `<div data-role="own-message" data-view="rendered" id="second">
           <button type="button" data-role="raw-toggle">Show raw</button>
         </div>`,
      );

      click("#second [data-role='raw-toggle']");

      expect(el("#second").dataset["view"]).toBe("raw");
      expect(el("[data-role='own-message']").dataset["view"]).toBe("rendered");
    });
  });
});

describe("installChatControls: state kept, an open panel", () => {
  beforeAll(() => {
    installChatControlsOnce();
  });
  afterAll(() => {
    document.body.innerHTML = "";
  });
  beforeEach(() => {
    document.body.innerHTML = CODEX_PAGE;
  });
  // LiveView rebuilds the server-rendered attributes on every patch, which would close an open panel. The DOM hook
  // carries the open state from the old element to the new one (app.js, LiveSocket `dom.onBeforeElUpdated`).
  describe("state kept across a LiveView patch: an open panel", () => {
    it("keeps an open panel open after a patch that rendered it closed", () => {
      const from = patched(true, "true");
      const to = patched(false, "false");

      keepOptionsState(from.panel, to.panel);

      expect(to.panel.classList.contains("is-open")).toBe(true);
    });
    it("keeps the toggle's aria-expanded in step with the open panel", () => {
      const from = patched(true, "true");
      const to = patched(false, "false");

      keepOptionsState(from.toggle, to.toggle);

      expect(to.toggle.getAttribute("aria-expanded")).toBe("true");
    });
  });
});

describe("installChatControls: state kept, a closed panel and other elements", () => {
  beforeAll(() => {
    installChatControlsOnce();
  });
  afterAll(() => {
    document.body.innerHTML = "";
  });
  beforeEach(() => {
    document.body.innerHTML = CODEX_PAGE;
  });
  describe("state kept across a LiveView patch: a closed panel and other elements", () => {
    it("leaves a closed panel closed", () => {
      const from = patched(false, "false");
      const to = patched(false, "false");

      keepOptionsState(from.panel, to.panel);
      keepOptionsState(from.toggle, to.toggle);

      expect(to.panel.classList.contains("is-open")).toBe(false);
      expect(to.toggle.getAttribute("aria-expanded")).toBe("false");
    });
    it("ignores elements that carry no options state", () => {
      const from = document.createElement("p");
      const to = document.createElement("p");
      to.textContent = "Patched";

      keepOptionsState(from, to);

      expect(to.classList.contains("is-open")).toBe(false);
      expect(to.hasAttribute("aria-expanded")).toBe(false);
    });
  });
});
