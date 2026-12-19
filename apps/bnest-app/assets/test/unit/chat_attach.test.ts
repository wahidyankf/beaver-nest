// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/chat_attach.js`: the Attach menu of the Codex composer. The Attach button opens a
// small menu; the library and camera choices click the composer's one file input, with or without the capture attribute.
// The listeners are delegated on the document, so they are installed once and each test rebuilds only the markup.

import { asDouble } from "../support/boundary";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { installChatAttach, keepAttachState } from "../../js/chat_attach.js";

const COMPOSER = `
  <form id="chat-composer-form">
    <button type="button" data-role="attach-toggle" aria-haspopup="menu" aria-expanded="false" aria-controls="attach-menu">Attach</button>
    <div id="attach-menu" data-role="attach-menu" role="menu" hidden>
      <button type="button" role="menuitem" data-role="attach-library">Photo library</button>
      <button type="button" role="menuitem" data-role="attach-camera">Camera</button>
    </div>
    <input type="file" name="images" data-role="attach-input" hidden>
    <textarea data-role="chat-composer"></textarea>
  </form>`;

function element<T extends Element>(selector: string, type: new () => T): T {
  const found = document.querySelector(selector);
  if (found === null) {
    throw new Error(`no element matches ${selector}`);
  }
  if (!(found instanceof type)) {
    throw new TypeError(`${selector} is not a ${type.name}`);
  }
  return found;
}

const toggle = (): HTMLButtonElement =>
  element("[data-role='attach-toggle']", HTMLButtonElement);
const menu = (): HTMLElement =>
  element("[data-role='attach-menu']", HTMLElement);
const input = (): HTMLInputElement =>
  element("[data-role='attach-input']", HTMLInputElement);
const choice = (role: string): HTMLButtonElement =>
  element(`[data-role='${role}']`, HTMLButtonElement);

function pressEscape(target: Element): void {
  target.dispatchEvent(
    new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Escape",
    }),
  );
}

function pressKey(target: Element, key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key,
  });
  target.dispatchEvent(event);
  return event;
}

beforeAll(() => {
  installChatAttach(document);
});

beforeEach(() => {
  document.body.innerHTML = COMPOSER;
});

// The Codex image attachments Rule scenarios that the attach menu checks prove:
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor attaches a photo from the library and sees its preview
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The camera option takes its photo through the camera input
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The attach menu moves between its choices from the keyboard
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A chosen source returns focus to the Attach button

describe("the Attach button", () => {
  it("opens the menu and reports it, and a second press closes it", () => {
    toggle().click();
    expect(menu().hidden).toBe(false);
    expect(toggle().getAttribute("aria-expanded")).toBe("true");

    toggle().click();
    expect(menu().hidden).toBe(true);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
  });

  it("moves focus to the first choice when it opens the menu", () => {
    toggle().click();
    expect(document.activeElement).toBe(choice("attach-library"));
  });

  it("closes the menu on a tap outside it, and keeps it open for a tap inside", () => {
    toggle().click();
    menu().click();
    expect(menu().hidden).toBe(false);

    element("textarea", HTMLTextAreaElement).click();
    expect(menu().hidden).toBe(true);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
  });

  it("closes on Escape and returns focus to itself when focus was in the menu", () => {
    toggle().click();
    pressEscape(choice("attach-library"));
    expect(menu().hidden).toBe(true);
    expect(document.activeElement).toBe(toggle());
  });

  it("closes on Escape from the message box and leaves focus where it was", () => {
    toggle().click();
    const box = element("textarea", HTMLTextAreaElement);
    box.focus();
    pressEscape(box);
    expect(menu().hidden).toBe(true);
    expect(document.activeElement).toBe(box);
  });
});

describe("the menu's choices", () => {
  it("Photo library removes the capture attribute and opens the photo input", () => {
    input().setAttribute("capture", "environment");
    let opened = 0;
    input().addEventListener("click", () => {
      opened += 1;
    });

    toggle().click();
    choice("attach-library").click();

    expect(input().hasAttribute("capture")).toBe(false);
    expect(opened).toBe(1);
    expect(menu().hidden).toBe(true);
  });

  it("Camera sets capture to the back camera and opens the same photo input", () => {
    let opened = 0;
    input().addEventListener("click", () => {
      opened += 1;
    });

    toggle().click();
    choice("attach-camera").click();

    expect(input().getAttribute("capture")).toBe("environment");
    expect(opened).toBe(1);
    expect(menu().hidden).toBe(true);
  });

  it("a patch keeps the chosen capture source on the replaced input", () => {
    input().setAttribute("capture", "environment");
    const replacement = document.createElement("input");
    replacement.dataset["role"] = "attach-input";

    keepAttachState(input(), replacement);

    expect(replacement.getAttribute("capture")).toBe("environment");
  });
});

describe("the menu's keyboard: moving between choices", () => {
  it("ArrowDown moves to the next choice and wraps from the last to the first", () => {
    toggle().click();
    pressKey(choice("attach-library"), "ArrowDown");
    expect(document.activeElement).toBe(choice("attach-camera"));

    pressKey(choice("attach-camera"), "ArrowDown");
    expect(document.activeElement).toBe(choice("attach-library"));
  });
  it("ArrowUp moves to the previous choice and wraps from the first to the last", () => {
    toggle().click();
    const event = pressKey(choice("attach-library"), "ArrowUp");
    expect(document.activeElement).toBe(choice("attach-camera"));
    expect(event.defaultPrevented).toBe(true);
  });
  it("Home and End move to the first and the last choice", () => {
    toggle().click();
    pressKey(choice("attach-library"), "End");
    expect(document.activeElement).toBe(choice("attach-camera"));

    pressKey(choice("attach-camera"), "Home");
    expect(document.activeElement).toBe(choice("attach-library"));
  });
});

describe("the menu's keyboard: leaving the menu", () => {
  it("leaves the arrow keys alone outside the menu", () => {
    toggle().click();
    const box = element("textarea", HTMLTextAreaElement);
    box.focus();
    const event = pressKey(box, "ArrowDown");
    expect(document.activeElement).toBe(box);
    expect(event.defaultPrevented).toBe(false);
  });
  it("Tab closes the menu and leaves the browser to move focus", () => {
    toggle().click();
    const event = pressKey(choice("attach-library"), "Tab");
    expect(menu().hidden).toBe(true);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(event.defaultPrevented).toBe(false);
  });
  it("returns focus to the Attach button once a choice is activated", () => {
    // Enter and Space on a focused button dispatch the click that the choice handles.
    toggle().click();
    choice("attach-camera").focus();
    choice("attach-camera").click();

    expect(menu().hidden).toBe(true);
    expect(document.activeElement).toBe(toggle());
  });
});

describe("keepAttachState across a LiveView patch", () => {
  it("carries an open menu and the Attach button's expanded state onto the new element", () => {
    menu().hidden = false;
    toggle().setAttribute("aria-expanded", "true");

    const nextMenu = document.createElement("div");
    nextMenu.dataset["role"] = "attach-menu";
    nextMenu.hidden = true;
    const nextToggle = document.createElement("button");
    nextToggle.dataset["role"] = "attach-toggle";
    nextToggle.setAttribute("aria-expanded", "false");

    keepAttachState(menu(), nextMenu);
    keepAttachState(toggle(), nextToggle);

    expect(nextMenu.hidden).toBe(false);
    expect(nextToggle.getAttribute("aria-expanded")).toBe("true");
  });

  it("leaves other elements and non-elements alone", () => {
    const other = document.createElement("div");
    other.dataset["role"] = "chat-composer";
    other.hidden = true;

    keepAttachState(choice("attach-library"), other);
    keepAttachState(asDouble<Element>(null), other);

    expect(other.hidden).toBe(true);
  });
});
