// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for the guards of `js/chat_keys.js`: a window without matchMedia, presses and input that
// land outside a composer, a key press two installs both see, and a box whose stylesheet already grows it.

import { afterEach, describe, expect, it } from "vitest";
import {
  fitComposerInput,
  installComposerKeys,
  isTouchPointer,
  keepFocusOnSendPress,
} from "../../js/chat_keys.js";
import { asDouble, must } from "../support/boundary";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("chat keys: guards", () => {
  it("reads a fine pointer when the window has no matchMedia", () => {
    expect(isTouchPointer(asDouble<Window>({}))).toBe(false);
  });
  it("leaves a press on the page itself alone", () => {
    const page = new EventTarget();
    keepFocusOnSendPress(asDouble<HTMLElement>(page));
    const press = new Event("pointerdown", { cancelable: true });

    page.dispatchEvent(press);

    expect(press.defaultPrevented).toBe(false);
  });
  it("leaves a box whose stylesheet grows it to the stylesheet", () => {
    const style = { height: "" };
    const box = asDouble<HTMLElement>({
      ownerDocument: {
        defaultView: { getComputedStyle: () => ({ fieldSizing: "content" }) },
      },
      style,
    });

    fitComposerInput(box);

    expect(style.height).toBe("");
  });
  it("sends once when a key press bubbles through two installs", () => {
    document.body.innerHTML =
      '<form><textarea data-role="chat-composer">Hello</textarea></form>';
    const form = must(document.querySelector("form"), "the form");
    const box = must(document.querySelector("textarea"), "the box");
    let sends = 0;
    form.requestSubmit = () => {
      sends += 1;
    };
    const view = asDouble<Window>({ matchMedia: () => ({ matches: false }) });
    installComposerKeys(form, view);
    installComposerKeys(document.body, view);

    box.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }),
    );

    expect(sends).toBe(1);
  });
  it("fits nothing for input outside a composer box", () => {
    document.body.innerHTML = '<input type="text" />';
    const field = must(document.querySelector("input"), "the field");
    installComposerKeys(document.body);

    field.dispatchEvent(new Event("input", { bubbles: true }));

    expect(field.style.height).toBe("");
  });
});
