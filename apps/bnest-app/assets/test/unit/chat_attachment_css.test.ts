import { describe, expect, it } from "vitest";
// oxlint-disable-next-line no-restricted-imports -- reads shipped CSS: each scenario asserts on shipped stylesheet text, and the spec corpus names unit as its proof
import { contrastRatio, hexOf } from "../support/shipped_css";
import {
  COMPACT,
  LANDSCAPE,
  PHONE,
  TABLET,
  WIDE,
  px,
  value,
  valueOrEmpty,
} from "./chat_attachment_css_support";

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
    const side = 64;
    expect(px(preview, "width", PHONE)).toBe(side);
    expect(px(preview, "height", PHONE)).toBe(side);
  });

  it("are 88 CSS pixels square from 42rem", () => {
    const side = 88;
    expect(px(preview, "width", WIDE)).toBe(side);
    expect(px(preview, "height", WIDE)).toBe(side);
  });

  it("show the whole photo, not a crop, on a neutral background", () => {
    const image = '[data-role="attachment-image"]';

    expect(value(image, "object-fit", PHONE)).toBe("contain");
    expect(value(image, "background", PHONE)).toBe("var(--bnest-paper)");
  });

  it("keep the remove badge inside the previews row, so the row does not scroll sideways", () => {
    // The badge hangs 0.9rem past its thumbnail's top and end edges; the row's padding holds it.
    const row = '[data-role="attachment-previews"]';
    const overhang = 14.4;

    expect(px(row, "padding-inline-end", PHONE)).toBeGreaterThanOrEqual(
      overhang,
    );
    expect(px(row, "padding-block-start", PHONE)).toBeGreaterThanOrEqual(
      overhang,
    );
  });
});

describe("a pending family photo", () => {
  // A photo sent while its upload is still in flight has no link wrapper
  // yet (message_photos.js renders the bare image), so the fixed box must
  // hold on the image itself, not only on the committed link box.
  const pending =
    '.family-chat-message-bubble [data-role="message-attachments"] > [data-role="message-attachment"]';

  it("keeps the same fixed 112 by 112 box as a committed photo", () => {
    const side = 112;
    expect(px(pending, "width", PHONE)).toBe(side);
    expect(px(pending, "height", PHONE)).toBe(side);
  });

  it("shows the whole photo, not a crop", () => {
    expect(value(pending, "object-fit", PHONE)).toBe("contain");
  });
});

describe("the refusal text", () => {
  it("reads at least 4.5 to 1 against the composer's fill", () => {
    const text = valueOrEmpty('[data-role="attachment-error"]', "color", PHONE);
    const composer = valueOrEmpty(".composer", "background", PHONE);
    const minimumContrast = 4.5;

    expect(contrastRatio(hexOf(text), hexOf(composer))).toBeGreaterThanOrEqual(
      minimumContrast,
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
    const side = 112;
    expect(px(link, "width", PHONE)).toBe(side);
    expect(px(link, "height", PHONE)).toBe(side);
  });
});

describe("the pending photos on a short window", () => {
  const preview = '[data-role="attachment-preview"]';
  const row = '[data-role="attachment-previews"]';

  it.each([
    ["landscape", LANDSCAPE],
    ["compact", COMPACT],
  ])("are 48 CSS pixels square in one row on a %s window", (_name, env) => {
    const side = 48;
    expect(px(preview, "width", env)).toBe(side);
    expect(px(preview, "height", env)).toBe(side);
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
    const touchTarget = 44;
    expect(px(dismiss, "min-width", PHONE)).toBe(touchTarget);
    expect(px(dismiss, "height", PHONE)).toBe(touchTarget);
  });

  it("takes 24 CSS pixels of height beside its text, the rest of its hit area reaching above and below", () => {
    const hit = px(dismiss, "height", PHONE);
    const above = px(inRow, "margin-block-start", PHONE);
    const below = px(inRow, "margin-block-end", PHONE);
    const height = 24;

    expect(hit + above + below).toBe(height);
  });

  it("sets its text on a line no taller than 24 CSS pixels", () => {
    const fontSize = px(text, "font-size", PHONE);
    const lineHeight = Number(value(text, "line-height", PHONE));
    const tallestLine = 24;

    expect(lineHeight * fontSize).toBeLessThanOrEqual(tallestLine);
  });
});

describe("the composer on a short window", () => {
  it.each([
    ["landscape", LANDSCAPE],
    ["compact", COMPACT],
  ])(
    "packs the composer's rows flush on a %s window, with a 4 CSS pixel column gap so the box's focus ring clears its neighbours",
    (_name, env) => {
      const focusRingGap = 4;
      expect(px(".composer", "row-gap", env)).toBe(0);
      expect(px(".composer", "column-gap", env)).toBeGreaterThanOrEqual(
        focusRingGap,
      );
      expect(px('[data-role="attachment-errors"]', "gap", env)).toBe(0);
    },
  );

  it("trims the composer's own padding and the message field's top padding", () => {
    const trimmedPadding = 6.4;
    expect(px(".composer", "padding-block-end", LANDSCAPE)).toBeLessThanOrEqual(
      trimmedPadding,
    );
    expect(px(".composer .fieldset", "padding-block-start", LANDSCAPE)).toBe(0);
  });

  it("gives the attach row no box, so its photo and refusal lines stack with the composer's zero gap", () => {
    expect(value('[data-role="attach-row"]', "display", LANDSCAPE)).toBe(
      "contents",
    );
  });

  it("trims the page shell's vertical padding, which belongs to the Codex chat alone", () => {
    const trimmedPadding = 6;
    expect(px(".chat-shell", "padding-block", LANDSCAPE)).toBeLessThanOrEqual(
      trimmedPadding,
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
      const touchTarget = 44;
      expect(send).toBeGreaterThanOrEqual(touchTarget);
    },
  );
});
