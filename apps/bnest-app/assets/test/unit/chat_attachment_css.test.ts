// Plain Vitest unit coverage for the shipped CSS of the Codex photo attachments (chat.feature, Rule "Codex image
// attachments") and the composer's touch targets: the thumbnail sizes and fit, the refusal's contrast and row, the
// short-window spacing, and the shared touch token every composer control sizes itself from. The values come from the
// shipped stylesheets through `support/shipped_css.ts`, so no value is copied here. The rendered boxes are checked in
// Chromium by the end-to-end layout scenarios.

/* oxlint-disable eslint/max-lines -- one suite covers chat attachment css end to end, and its fixtures are shared across the cases; splitting it would scatter them */
// oxlint-disable-next-line no-restricted-imports -- reads shipped CSS: each scenario asserts on shipped stylesheet text, and the spec corpus names unit as its proof
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// oxlint-disable-next-line no-restricted-imports -- reads shipped CSS: each scenario asserts on shipped stylesheet text, and the spec corpus names unit as its proof
import {
  contrastRatio,
  declarationsFor,
  hexOf,
  lengthPx,
  resolveVars,
  type Environment,
} from "../support/shipped_css";

const PHONE: Environment = { width: 390, height: 844, coarse: true };
// 42rem is 672 CSS pixels, so a 1024 pixel window takes the wider thumbnail rule.
const WIDE: Environment = { width: 1024, height: 768, coarse: false };
// A landscape phone (844 by 390) and a compact phone (390 by 420) are both under 33 rem tall, so the short-window rules
// hold there. The landscape window is wider than 42 rem, where the 88 pixel thumbnail rule would otherwise apply.
const LANDSCAPE: Environment = { width: 844, height: 390, coarse: true };
const COMPACT: Environment = { width: 390, height: 420, coarse: true };
const TABLET: Environment = { width: 768, height: 1024, coarse: true };

function value(
  selector: string,
  property: string,
  env: Environment,
): string | undefined {
  return declarationsFor(selector, env)[property];
}

/** A declared length in CSS pixels, with `var()` references resolved first. */
function px(selector: string, property: string, env: Environment): number {
  return lengthPx(resolveVars(value(selector, property, env) ?? ""), env);
}

// The composer rules ship in chat_shared.css (both rooms share them) with
// the room's own overrides in app.css; the page loads both, so the checks
// read both.
const APP_CSS = [
  readFileSync(new URL("../../css/chat_shared.css", import.meta.url), "utf8"),
  readFileSync(new URL("../../css/app.css", import.meta.url), "utf8"),
].join("\n");

// The layout scenarios of the Codex image attachments Rule that these CSS rule checks prove:
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The attach row fits inside the composer on a phone
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Four photos and a refusal leave the conversation room on a landscape window
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Four photos and two refusals leave the conversation at least 120 pixels on a compact window
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Four photos and two refusals leave the conversation room on a landscape window
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Every control in the message composer is a full-size touch target
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Attach, the message box and Send share one height at rest
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Attach and Send keep one height with photos and a refusal
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Attach button, the message box and Send keep a gap on a short window
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The page and the message composer never scroll sideways with photos and a refusal

describe("the pending photo thumbnails", () => {
  const preview = '[data-role="attachment-preview"]';

  it("are 64 CSS pixels square on a phone", () => {
    expect(px(preview, "width", PHONE)).toBe(64);
    expect(px(preview, "height", PHONE)).toBe(64);
  });

  it("are 88 CSS pixels square from 42rem", () => {
    expect(px(preview, "width", WIDE)).toBe(88);
    expect(px(preview, "height", WIDE)).toBe(88);
  });

  it("show the whole photo, not a crop, on a neutral background", () => {
    const image = '[data-role="attachment-image"]';

    expect(value(image, "object-fit", PHONE)).toBe("contain");
    expect(value(image, "background", PHONE)).toBe("var(--bnest-paper)");
  });

  it("keep the remove badge inside the previews row, so the row does not scroll sideways", () => {
    // The badge hangs 0.9rem past its thumbnail's top and end edges; the row's padding holds it.
    const row = '[data-role="attachment-previews"]';

    expect(px(row, "padding-inline-end", PHONE)).toBeGreaterThanOrEqual(14.4);
    expect(px(row, "padding-block-start", PHONE)).toBeGreaterThanOrEqual(14.4);
  });
});

describe("the refusal text", () => {
  it("reads at least 4.5 to 1 against the composer's fill", () => {
    const text = value('[data-role="attachment-error"]', "color", PHONE) ?? "";
    const composer = value(".composer", "background", PHONE) ?? "";

    expect(contrastRatio(hexOf(text), hexOf(composer))).toBeGreaterThanOrEqual(
      4.5,
    );
  });

  it("sits after its text: the notice is one inline flow, so the dismiss button follows the text's last word", () => {
    expect(value(".inline-notice", "display", WIDE)).toBe("block");
    expect(value(".inline-notice-text", "display", WIDE)).toBe("inline");
    expect(value(".inline-notice-dismiss", "display", WIDE)).toBe(
      "inline-grid",
    );
    expect(value(".inline-notice-dismiss", "vertical-align", WIDE)).toBe("top");
    expect(["static", "relative"]).toContain(
      value(".inline-notice-dismiss", "position", WIDE),
    );
    expect(value(".inline-notice", "padding-inline-end", WIDE)).toBeUndefined();
  });
});

describe("a sent photo", () => {
  it("shows the whole photo on a neutral background in its fixed box", () => {
    const image = '.own-message [data-role="message-attachment"]';
    const link = '.own-message [data-role="message-attachment-link"]';

    expect(value(image, "object-fit", PHONE)).toBe("contain");
    expect(value(link, "background", PHONE)).toBe("var(--bnest-paper)");
    expect(px(link, "width", PHONE)).toBe(112);
    expect(px(link, "height", PHONE)).toBe(112);
  });
});

describe("the pending photos on a short window", () => {
  const preview = '[data-role="attachment-preview"]';
  const row = '[data-role="attachment-previews"]';

  it.each([
    ["landscape", LANDSCAPE],
    ["compact", COMPACT],
  ])("are 48 CSS pixels square in one row on a %s window", (_name, env) => {
    expect(px(preview, "width", env)).toBe(48);
    expect(px(preview, "height", env)).toBe(48);
    expect(value(row, "flex-wrap", env)).toBe("nowrap");
  });

  it.each([
    ["landscape", LANDSCAPE],
    ["compact", COMPACT],
  ])("scroll sideways inside their own row on a %s window", (_name, env) => {
    // Only this row scrolls, so the page itself never does; the row cannot be wider than the composer.
    expect(value(row, "overflow-x", env)).toBe("auto");
    expect(value(row, "max-width", env)).toBe("100%");
  });

  it("wrap on a phone held upright, which is taller than a short window", () => {
    expect(value(row, "flex-wrap", PHONE)).toBe("wrap");
    expect(value(row, "overflow-x", PHONE)).toBeUndefined();
  });
});

describe("the refusal row on a short window", () => {
  const dismiss = '[data-role="attachment-dismiss"]';
  const inRow = ".inline-notice-dismiss";
  const text = '[data-role="attachment-error"]';

  it("keeps the dismiss button at the shared 44 CSS pixel token and stops it shrinking when its text wraps", () => {
    expect(value(dismiss, "flex", PHONE)).toBe("none");
    expect(px(dismiss, "min-width", PHONE)).toBe(44);
    expect(px(dismiss, "height", PHONE)).toBe(44);
  });

  it("takes 24 CSS pixels of height beside its text, the rest of its hit area reaching above and below", () => {
    const hit = px(dismiss, "height", PHONE);
    const above = px(inRow, "margin-block-start", PHONE);
    const below = px(inRow, "margin-block-end", PHONE);

    expect(hit + above + below).toBe(24);
  });

  it("sets its text on a line no taller than 24 CSS pixels", () => {
    const fontSize = px(text, "font-size", PHONE);
    const lineHeight = Number(value(text, "line-height", PHONE));

    expect(lineHeight * fontSize).toBeLessThanOrEqual(24);
  });
});

describe("the composer on a short window", () => {
  it.each([
    ["landscape", LANDSCAPE],
    ["compact", COMPACT],
  ])(
    "packs the composer's rows flush on a %s window, with a 4 CSS pixel column gap so the box's focus ring clears its neighbours",
    (_name, env) => {
      expect(px(".composer", "row-gap", env)).toBe(0);
      expect(px(".composer", "column-gap", env)).toBeGreaterThanOrEqual(4);
      expect(px('[data-role="attachment-errors"]', "gap", env)).toBe(0);
    },
  );

  it("trims the composer's own padding and the message field's top padding", () => {
    expect(px(".composer", "padding-block-end", LANDSCAPE)).toBeLessThanOrEqual(
      6.4,
    );
    expect(px(".composer .fieldset", "padding-block-start", LANDSCAPE)).toBe(0);
  });

  it("gives the attach row no box, so its photo and refusal lines stack with the composer's zero gap", () => {
    expect(value('[data-role="attach-row"]', "display", LANDSCAPE)).toBe(
      "contents",
    );
  });

  it("trims the page shell's vertical padding, which belongs to the Codex chat alone", () => {
    expect(px(".chat-shell", "padding-block", LANDSCAPE)).toBeLessThanOrEqual(
      6,
    );
  });
});

describe("the Attach button and Send share one height", () => {
  const attach = '[data-role="attach-toggle"]';

  it.each([
    ["phone", PHONE],
    ["tablet", TABLET],
    ["landscape", LANDSCAPE],
    ["compact", COMPACT],
  ])(
    "take one min-height on a %s window, equal to the message box's resting height",
    (_name, env) => {
      const send = px(".send-button", "min-height", env);

      expect(px(attach, "min-height", env)).toBe(send);
      expect(px(".composer textarea", "min-height", env)).toBe(send);
      expect(send).toBeGreaterThanOrEqual(44);
    },
  );
});

// The composer's touch floor: the repo rule is a 44 CSS pixel minimum, resolved from the shipped :root token.
const TOUCH_FLOOR_PX = lengthPx(resolveVars("var(--touch-min)"), PHONE);

/**
 * Each size declaration in the sheet that breaks the composer's touch rule. A size off the shared token is a violation;
 * the Attach button's height is the one exception, since it shares Send's height and may be taller than the token but
 * never shorter than the floor.
 */
function controlSizeViolations(sheet: string): string[] {
  const control =
    /attach-toggle|attach-menu.*menuitem|attachment-remove|attachment-dismiss|inline-notice-dismiss/u;
  const violations: string[] = [];
  for (const [, selector = "", body = ""] of sheet.matchAll(
    /([^{}]+)\{([^{}]*)\}/gu,
  )) {
    const name = selector.trim();
    if (!control.test(name) || name.includes("> span")) continue;
    if (/2\.75rem/u.test(body)) violations.push(`${name}: literal 2.75rem`);
    for (const [, property = "", size = ""] of body.matchAll(
      /(min-height|min-width|width|height)\s*:\s*([^;]+);/gu,
    )) {
      const declared = size.trim();
      if (property === "min-height" && name.includes("attach-toggle")) {
        const height =
          declared === "var(--touch-min)"
            ? TOUCH_FLOOR_PX
            : lengthPx(resolveVars(declared), PHONE);
        if (!(height >= TOUCH_FLOOR_PX))
          violations.push(`${name} ${property}: ${declared}`);
      } else if (declared !== "var(--touch-min)") {
        violations.push(`${name} ${property}: ${declared}`);
      }
    }
  }
  return violations;
}

describe("the shared touch target: the size", () => {
  it("is 44 CSS pixels, declared once on the root", () => {
    expect(value(":root", "--touch-min", PHONE)).toBe("2.75rem");
  });
  it("sizes the Attach button's width, its menu items and the photo and refusal dismiss buttons from it", () => {
    for (const selector of [
      '[data-role="attach-menu"] [role="menuitem"]',
      '[data-role="attachment-dismiss"]',
    ]) {
      for (const property of ["min-height", "min-width", "width", "height"]) {
        const size = value(selector, property, PHONE);
        if (size !== undefined)
          expect(size, `${selector} ${property}`).toBe("var(--touch-min)");
      }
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
