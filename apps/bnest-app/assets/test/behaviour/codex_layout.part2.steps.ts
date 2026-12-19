import { expect } from "vitest";
import {
  declarationsFor,
  imageSizingRules,
  resolveVars,
} from "../support/shipped_css";
import type { Environment } from "../support/shipped_css";
import { recall } from "./support/scenario_memory";
import {
  CODE_BLOCK_MAX_PX,
  CORAL_RING,
  HEADER_CONTROLS,
  SCREEN_IMAGE_SHARE,
  TOUCH_TARGET_PX,
  laidOut,
  pixels,
  scrolls,
  step,
} from "./codex_layout.part1.steps";

/** The composer text size that keeps iOS Safari from zooming in on focus. */
const NO_ZOOM_FONT_PX = 16;

step("the header controls are at least 44 pixels tall", () => {
  const env = laidOut();
  for (const selector of HEADER_CONTROLS) {
    const declared = declarationsFor(selector, env);
    const height = pixels(
      declared["min-height"],
      `${selector} min-height`,
      env,
    );
    expect(
      height,
      `${selector} is ${height} px tall on a touch pointer`,
    ).toBeGreaterThanOrEqual(TOUCH_TARGET_PX);
  }
});

step("the message composer text is 16 pixels", () => {
  const env = laidOut();
  const size = pixels(
    declarationsFor(".composer textarea", env)["font-size"],
    "the composer text size",
    env,
  );
  expect(size, "the composer text size").toBe(NO_ZOOM_FONT_PX);
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex diagram source is at least 44 pixels tall on a touch screen
step("the diagram source summary is at least 44 pixels tall", () => {
  const env = laidOut();
  const height = pixels(
    declarationsFor(".bnest-diagram-source summary", env)["min-height"],
    "the diagram source min-height",
    env,
  );
  expect(
    height,
    "the diagram source is shorter than a touch target",
  ).toBeGreaterThanOrEqual(TOUCH_TARGET_PX);
});

// --- Then: scroll cues and height caps ------------------------------------------------
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Codex tables and code blocks show that they scroll
step("the wide table and the code block show a scroll cue", () => {
  const env = laidOut();
  expect(recall<string>("codexPrompt")).toBeTruthy();
  for (const selector of [".markdown-body table", ".markdown-body pre"]) {
    const declared = declarationsFor(selector, env);
    expect(scrolls(declared, "x"), `${selector} does not scroll sideways`).toBe(
      true,
    );
    const background =
      declared["background"] ?? declared["background-image"] ?? "";
    expect(
      background.includes("linear-gradient") && background.includes("local"),
      `${selector} has no scroll cue`,
    ).toBe(true);
  }
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A Codex reply does not overflow the phone width
step("the page does not overflow horizontally at 390 pixels", () => {
  // Checks the declared rules only: the reply picture's cap (`.markdown-body img`), that no other shipped rule for an
  // image outside a diagram lifts that cap, and that the wide table, the code block and the diagram canvas scroll
  // inside their own boxes. A diagram's picture is allowed to be wider than its bubble, because its canvas scrolls it.
  // Whether the page actually overflows is measured in Chromium (bnest-app-fe-e2e), because no layout engine runs here.
  // A width the diagram script sets at run time is not read here either.
  const env = laidOut();
  expect(
    declarationsFor(".markdown-body img", env)["max-width"],
    "the reply picture can be wider than its bubble",
  ).toBe("100%");
  for (const rule of imageSizingRules(env)) {
    if (rule.selector.includes(".bnest-diagram")) {
      continue;
    }
    if (rule.property === "max-width") {
      expect(rule.value, `${rule.selector} lifts the picture cap`).toBe("100%");
    }
  }
  for (const selector of [
    ".markdown-body table",
    ".markdown-body pre",
    ".bnest-diagram-canvas",
  ]) {
    expect(
      scrolls(declarationsFor(selector, env), "x"),
      `${selector} does not scroll sideways`,
    ).toBe(true);
  }
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A long Codex code block scrolls inside a height limit
step("the code block is no taller than 384 pixels and scrolls", () => {
  const env = laidOut();
  const declared = declarationsFor(".markdown-body pre", env);
  const height = pixels(
    declared["max-height"],
    "the code block max-height",
    env,
  );
  expect(height, "the code block height cap").toBeLessThanOrEqual(
    CODE_BLOCK_MAX_PX,
  );
  expect(
    scrolls(declared, "y"),
    "the code block does not scroll vertically",
  ).toBe(true);
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A Codex picture fits a short screen
step("the logo is no taller than 70 percent of the screen height", () => {
  const env = laidOut();
  const height = pixels(
    declarationsFor(".markdown-body img", env)["max-height"],
    "the image max-height",
    env,
  );
  expect(height, "the image height cap").toBeLessThanOrEqual(
    SCREEN_IMAGE_SHARE * env.height,
  );
});

// --- Then: the composer and the header on a phone ----------------------------------------
/**
 * The top and bottom padding of a box in pixels, from its `padding` shorthand or its longhands.
 * @param {Readonly<Record<string, string>>} declared - The box's declarations.
 * @param {Environment} env - The viewport the page is laid out for.
 * @param {string} label - The box's name for failure messages.
 * @returns {[number, number]} The top and bottom padding.
 */
export function paddingBlockPx(
  declared: Readonly<Record<string, string>>,
  env: Environment,
  label: string,
): [number, number] {
  // The shorthand runs top, right, bottom, left; with one or two values the bottom repeats the top.
  const shorthand = (declared["padding"] ?? "0").trim().split(/\s+/u);
  const top = declared["padding-top"] ?? shorthand[0] ?? "0";
  const bottom =
    declared["padding-bottom"] ?? shorthand[2] ?? shorthand[0] ?? "0";
  return [
    pixels(top, `${label} padding-top`, env),
    pixels(bottom, `${label} padding-bottom`, env),
  ];
}

// --- Then: focus rings ------------------------------------------------------------------
export function ringOf(selector: string): string {
  return resolveVars(declarationsFor(selector, laidOut())["outline"] ?? "");
}

step("a focused link shows the coral focus ring", () => {
  expect(ringOf(".markdown-body a:focus-visible"), "the link focus ring").toBe(
    CORAL_RING,
  );
});
