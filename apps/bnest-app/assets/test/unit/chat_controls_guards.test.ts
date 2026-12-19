// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for the guards of `js/chat_controls.js`: events whose target is not an element, a Clear
// chat button without its confirmation, an options toggle without its panel, and a patch of a node that is not an
// element. Each one leaves the page as it was.

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { keepOptionsState } from "../../js/chat_controls.js";
import { asDouble } from "../support/boundary";
import { click, el, installChatControlsOnce } from "./chat_controls_support";

beforeAll(() => {
  installChatControlsOnce();
});

beforeEach(() => {
  document.body.innerHTML = "";
});

/**
 * Dispatches an event from a text node, so its target is not an element.
 *
 * @param {Event} event - The event to dispatch.
 * @returns {void}
 */
function fromText(event: Event): void {
  const text = document.createTextNode("text");
  document.body.append(text);
  text.dispatchEvent(event);
}

describe("chat controls: guards", () => {
  it("ignores a click, an Escape, and a focus move whose target is not an element", () => {
    document.body.innerHTML =
      '<div data-role="chat-options" class="chat-options is-open"></div>';

    fromText(new MouseEvent("click", { bubbles: true }));
    fromText(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Escape",
      }),
    );
    fromText(new FocusEvent("focusout", { bubbles: true }));

    expect(el("[data-role='chat-options']").classList.contains("is-open")).toBe(
      true,
    );
  });
  it("opens nothing when Clear chat has no confirmation", () => {
    document.body.innerHTML =
      '<div data-role="clear-chat-group"><button type="button" data-role="clear-chat" aria-expanded="false">Clear chat</button></div>';

    click("[data-role='clear-chat']");

    expect(el("[data-role='clear-chat']").getAttribute("aria-expanded")).toBe(
      "false",
    );
  });
  it("opens nothing when the options toggle has no panel", () => {
    document.body.innerHTML =
      '<button type="button" data-role="chat-options-toggle" aria-expanded="false">Options</button>';

    click("[data-role='chat-options-toggle']");

    expect(
      el("[data-role='chat-options-toggle']").getAttribute("aria-expanded"),
    ).toBe("false");
  });
  it("keeps no state across a patch of a node that is not an element", () => {
    const to = document.createElement("div");

    keepOptionsState(asDouble<Element>(document.createTextNode("text")), to);

    expect(to.className).toBe("");
  });
});
