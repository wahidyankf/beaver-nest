// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/family_chat/composer_height.js`: the Family Chat composer grows with its draft
// up to a cap of five lines and then scrolls (FC-04). The arithmetic is tested on plain numbers; the element test
// checks what the page writes into the textarea's own height and overflow.

import { describe, expect, it } from "vitest";
import {
  composerHeightFor,
  fitComposerInput,
  lengthToPx,
} from "../../../js/family_chat/composer_height.js";

describe("composerHeightFor", () => {
  it("grows to the content plus the borders while the draft fits under the cap", () => {
    expect(
      composerHeightFor({ borderPx: 4, capPx: 146.4, scrollHeight: 58 }),
    ).toEqual({
      heightPx: 62,
      scrolls: false,
    });
  });

  it("stops at the cap and scrolls once the draft is taller than the cap", () => {
    expect(
      composerHeightFor({ borderPx: 4, capPx: 146.4, scrollHeight: 310 }),
    ).toEqual({
      heightPx: 146.4,
      scrolls: true,
    });
  });

  it("has no cap when none is declared", () => {
    expect(
      composerHeightFor({
        borderPx: 4,
        capPx: Number.POSITIVE_INFINITY,
        scrollHeight: 310,
      }),
    ).toEqual({
      heightPx: 314,
      scrolls: false,
    });
  });
});

describe("lengthToPx", () => {
  // 9.15rem at 16 pixels a rem, and the decimal places a float comparison holds to.
  const REM_CAP_PX = 146.4;
  const DIGITS = 6;

  it("reads px and rem, with rem at the page's 16 pixels", () => {
    expect(lengthToPx("146.4px")).toBe(REM_CAP_PX);
    expect(lengthToPx("9.15rem")).toBeCloseTo(REM_CAP_PX, DIGITS);
  });

  it("reads min() of a length and a window-height unit against the window's height", () => {
    // 22svh of a 390 px window is 85.8 px, under the cap; of an 844 px window it is over.
    const shortWindow = 390;
    const shortCap = 85.8;
    const tallWindow = 844;
    // 50vh of a 400 px window.
    const window = 400;
    const halfWindow = 200;
    expect(lengthToPx("min(9.15rem, 22svh)", shortWindow)).toBeCloseTo(
      shortCap,
      DIGITS,
    );
    expect(lengthToPx("min(9.15rem, 22svh)", tallWindow)).toBeCloseTo(
      REM_CAP_PX,
      DIGITS,
    );
    expect(lengthToPx("max(1px, 50vh)", window)).toBeCloseTo(
      halfWindow,
      DIGITS,
    );
  });

  it("applies no cap to a window-height unit when the window's height is unknown", () => {
    expect(Number.isNaN(lengthToPx("22svh"))).toBe(true);
    expect(Number.isNaN(lengthToPx("min(9.15rem, 22svh)"))).toBe(true);
  });

  it("reads nothing else as a length, so the caller applies no cap", () => {
    expect(Number.isNaN(lengthToPx("none"))).toBe(true);
    expect(Number.isNaN(lengthToPx(""))).toBe(true);
  });
});

describe("fitComposerInput", () => {
  it("sets the textarea height from its content, and scrolls only past the cap", () => {
    const textarea = document.createElement("textarea");
    textarea.style.maxHeight = "9.15rem";
    document.body.append(textarea);
    let content = 310;
    Object.defineProperty(textarea, "scrollHeight", {
      configurable: true,
      get: () => content,
    });

    fitComposerInput(textarea);
    expect(textarea.style.height).toBe("146.4px");
    expect(textarea.style.overflowY).toBe("auto");

    const shortContent = 62;
    content = shortContent;
    fitComposerInput(textarea);
    expect(textarea.style.height).toBe("62px");
    expect(textarea.style.overflowY).toBe("hidden");
    textarea.remove();
  });
});
