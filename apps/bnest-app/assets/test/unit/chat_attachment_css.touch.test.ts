import { describe, expect, it } from "vitest";
import {
  APP_CSS,
  PHONE,
  TOUCH_FLOOR_PX,
  controlSizeViolations,
  px,
  value,
} from "./chat_attachment_css_support";

describe("the shared touch target: the size", () => {
  it("is 44 CSS pixels, declared once on the root", () => {
    expect(value(":root", "--touch-min", PHONE)).toBe("2.75rem");
  });
  it("sizes the Attach button's width, its menu items and the photo and refusal dismiss buttons from it", () => {
    const declared = [
      '[data-role="attach-menu"] [role="menuitem"]',
      '[data-role="attachment-dismiss"]',
    ]
      .flatMap((selector) =>
        ["min-height", "min-width", "width", "height"].map((property) => ({
          label: `${selector} ${property}`,
          size: value(selector, property, PHONE),
        })),
      )
      .filter((entry) => entry.size !== undefined);
    for (const entry of declared) {
      expect(entry.size, entry.label).toBe("var(--touch-min)");
    }
    expect(value('[data-role="attach-toggle"]', "min-width", PHONE)).toBe(
      "var(--touch-min)",
    );
  });
  it("keeps the Attach button's height at or above the 44 CSS pixel floor, sharing Send's height", () => {
    expect(
      px('[data-role="attach-toggle"]', "min-height", PHONE),
    ).toBeGreaterThanOrEqual(TOUCH_FLOOR_PX);
  });
});

describe("the shared touch target: the floor and failures", () => {
  it("holds every composer control rule in app.css to the touch token, or to the floor for Attach's height", () => {
    expect(APP_CSS).toMatch(/attach-toggle/u);
    expect(controlSizeViolations(APP_CSS)).toEqual([]);
  });
  it("fails a control declared below the 44 CSS pixel floor", () => {
    expect(
      controlSizeViolations(
        '[data-role="attach-toggle"] {\n  min-height: 40px;\n}',
      ),
    ).not.toEqual([]);
    expect(
      controlSizeViolations(
        '[data-role="attachment-dismiss"] {\n  min-height: 40px;\n}',
      ),
    ).not.toEqual([]);
  });
  it("accepts an Attach button declared taller than the floor", () => {
    expect(
      controlSizeViolations(
        '[data-role="attach-toggle"] {\n  min-height: 3.25rem;\n}',
      ),
    ).toEqual([]);
  });
});
