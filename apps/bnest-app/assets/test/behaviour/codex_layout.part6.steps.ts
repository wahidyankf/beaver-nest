import { expect } from "vitest";
import { declarationsFor, type Environment } from "../support/shipped_css";
import {
  ATTACH_ROW,
  ATTACH_TOGGLE,
  COMPOSER_CONTROLS,
  COMPOSER_TEXTAREA,
  DISMISS_SELECTOR,
  ERRORS_SELECTOR,
  IN_ROW_DISMISS_SELECTOR,
  PREVIEWS_SELECTOR,
  PREVIEW_SELECTOR,
  SEND_BUTTON,
  attachPhoto,
  borderPx,
  composerModel,
  declaredLength,
  gapPx,
  largestDeclared,
  paddingPx,
  refuse,
  shownRefusals,
  sizedAtLeast,
  unsupportedRefusal,
  visibleRefusalLimit,
} from "./codex_layout.part5.steps";
import { laidOut, scrolls, step } from "./codex_layout.part1.steps";

/**
 * The composer's height in this window: the photo line and the refusal rows, each on a line of its own, then the message
 * line. Attach sits on the message line, left of the box and Send, because the attach row has no box of its own.
 */
function composerPixels(env: Environment, refusals: number): number {
  const model = composerModel();
  const toggle = largestDeclared(ATTACH_TOGGLE, ["height", "min-height"], env);
  const thumbnail = largestDeclared(PREVIEW_SELECTOR, ["height"], env);
  const photoLine =
    model.photos > 0
      ? thumbnail +
        paddingPx(PREVIEWS_SELECTOR, "start", env) +
        paddingPx(PREVIEWS_SELECTOR, "end", env)
      : 0;

  const refusalRow =
    largestDeclared(DISMISS_SELECTOR, ["height"], env) +
    largestDeclared(IN_ROW_DISMISS_SELECTOR, ["margin-block-start"], env) +
    largestDeclared(IN_ROW_DISMISS_SELECTOR, ["margin-block-end"], env);
  const errorsGap = gapPx(ERRORS_SELECTOR, env);
  const errors = refusals * refusalRow + Math.max(0, refusals - 1) * errorsGap;
  // The composer's own gap follows every line above the message line.
  const lines = [photoLine, refusals > 0 ? errors : 0].filter(
    (line) => line > 0,
  );
  const attachRows =
    lines.reduce((sum, line) => sum + line, 0) +
    lines.length * gapPx(".composer", env);

  const messageRow = Math.max(
    largestDeclared(COMPOSER_TEXTAREA, ["min-height"], env),
    largestDeclared(SEND_BUTTON, ["min-height", "height"], env),
    toggle,
  );
  return (
    paddingPx(".composer", "start", env) +
    paddingPx(".composer", "end", env) +
    borderPx(".composer", "top", env) +
    attachRows +
    messageRow
  );
}

/** The parts of the conversation's box: the panel less its border, the header (with its padding and border), and the composer. */
export function conversationParts(
  env: Environment,
  refusals: number,
): {
  panel: number;
  header: number;
  composer: number;
  room: number;
} {
  const panel =
    largestDeclared(".chat-panel", ["height"], env) -
    borderPx(".chat-panel", "top", env) -
    borderPx(".chat-panel", "bottom", env);
  const header =
    largestDeclared(".chat-header", ["height", "min-height"], env) +
    paddingPx(".chat-header", "start", env) +
    paddingPx(".chat-header", "end", env) +
    borderPx(".chat-header", "bottom", env);
  const composer = composerPixels(env, refusals);
  return { panel, header, composer, room: panel - header - composer };
}

/** The packing the short window declares: no gap, no top padding on the message field, and a trimmed bottom. */
function declaredComposerPacking(env: Environment): void {
  expect(gapPx(".composer", env), "the composer row gap").toBe(0);
  expect(
    declaredLength(".composer", "column-gap", env) ??
      declaredLength(".composer", "gap", env),
    "the composer column gap",
  ).toBeGreaterThanOrEqual(4);
  expect(
    declaredLength(".composer .fieldset", "padding-block-start", env),
    "the message field top padding",
  ).toBe(0);
  expect(
    declarationsFor(ATTACH_ROW, env)["display"],
    "the attach row has a box of its own",
  ).toBe("contents");
  expect(
    declaredLength(".composer", "padding-block-end", env),
    "the composer bottom padding",
  ).toBeLessThanOrEqual(6.4);
}

step("the visitor attaches the photo {string} from the photo library", () => {
  attachPhoto();
});

step("the visitor attaches two text files and a fifth photo at once", () => {
  // The two text files are one refusal in production (identical messages show once); the fifth photo is refused as
  // the photo limit allows.
  refuse(unsupportedRefusal(), unsupportedRefusal());
  attachPhoto();
});

step("the visitor attaches the file {string} that is not a photo", () => {
  refuse(unsupportedRefusal());
});

function refusalsAre(count: string): void {
  const expected = Number(count);
  expect(
    expected,
    "the production code shows at most this many refusals",
  ).toBeLessThanOrEqual(visibleRefusalLimit());
  expect(shownRefusals(composerModel()), "the composer's refusals").toBe(
    expected,
  );
}

step("the composer shows {int} refusals", refusalsAre);

step("the composer shows {int} refusal", refusalsAre);

step(
  "every control in the message composer is at least {int} pixels square",
  (minimum) => {
    const env = laidOut();
    for (const selector of COMPOSER_CONTROLS)
      sizedAtLeast(selector, Number(minimum), env);
  },
);

step("the page and the message composer do not scroll sideways", () => {
  const env = laidOut();
  for (const selector of ["body", ".chat-shell", ".chat-panel", ".composer"]) {
    expect(
      scrolls(declarationsFor(selector, env), "x"),
      `${selector} scrolls sideways`,
    ).toBe(false);
  }
  const row = declarationsFor(PREVIEWS_SELECTOR, env);
  expect(row["min-width"], "the photo row can be wider than the composer").toBe(
    "0",
  );
  if (scrolls(row, "x")) {
    // A row that scrolls inside itself is no wider than the composer.
    expect(
      row["max-width"],
      "the photo row can be wider than the composer",
    ).toBe("100%");
  }
});

step(
  "the message composer takes at most {int} percent of the screen height",
  (percent) => {
    const env = laidOut();
    declaredComposerPacking(env);
    const height = composerPixels(env, shownRefusals(composerModel()));
    expect(
      height,
      `the composer is ${height} px of a ${env.height} px window`,
    ).toBeLessThanOrEqual((env.height * Number(percent)) / 100);
  },
);

step("the pending photos sit in one row of about {int} pixels", (width) => {
  const env = laidOut();
  expect(
    composerModel().photos,
    "the scenario attached no photo",
  ).toBeGreaterThan(0);
  expect(
    largestDeclared(PREVIEW_SELECTOR, ["width"], env),
    "the photo thumbnail width",
  ).toBeCloseTo(Number(width), 3);
  const row = declarationsFor(PREVIEWS_SELECTOR, env);
  expect(row["flex-wrap"], "the photos wrap onto more rows").toBe("nowrap");
  expect(row["overflow-x"], "the photo row does not scroll sideways").toBe(
    "auto",
  );
});

step(
  "the conversation is at least {int} percent of the screen height with the pending photos",
  (percent) => {
    const env = laidOut();
    expect(
      composerModel().photos,
      "the scenario attached no photo",
    ).toBeGreaterThan(0);
    declaredComposerPacking(env);
    const parts = conversationParts(env, shownRefusals(composerModel()));
    expect(
      parts.room,
      `the conversation is ${parts.room} px of a ${env.height} px window (panel ${parts.panel}, header ${parts.header}, composer ${parts.composer})`,
    ).toBeGreaterThanOrEqual((env.height * Number(percent)) / 100);
  },
);

step(
  "the conversation is at least {int} pixels tall with the pending photos",
  (pixelCount) => {
    const env = laidOut();
    expect(
      composerModel().photos,
      "the scenario attached no photo",
    ).toBeGreaterThan(0);
    declaredComposerPacking(env);
    const parts = conversationParts(env, shownRefusals(composerModel()));
    expect(
      parts.room,
      `the conversation is ${parts.room} px tall (panel ${parts.panel}, header ${parts.header}, composer ${parts.composer})`,
    ).toBeGreaterThanOrEqual(Number(pixelCount));
  },
);
