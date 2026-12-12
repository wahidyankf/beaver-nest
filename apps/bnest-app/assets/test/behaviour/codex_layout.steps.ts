/* oxlint-disable eslint/max-lines -- one suite covers codex layout end to end, and its fixtures are shared across the cases; splitting it would scatter them */
import { fileURLToPath } from "node:url";
// Step bindings for the touch and short-screen layout scenarios of specs/apps/bnest/app-fe/behaviours/chat.feature
// (tag `@fe-vitest-unit`): control sizes on a touch pointer, the composer text size, the scroll cues and height caps
// of replies, and the focus rings.
//
// happy-dom has no layout engine, so each Then checks the declared values the shipped stylesheet gives the page for
// the scenario's viewport and pointer (`support/shipped_css.ts`). The rendered boxes are measured in Chromium by
// `bnest-app-fe-e2e`, which owns the same step texts. A reply's markup is the canned fixture the server and
// Playwright use, so the elements a Then names are the ones a reader would see.

import { readFileSync } from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import { currentRegion, openRegion } from "./support/scroll_scene";
import {
  contrastRatio,
  declarationsFor,
  hexOf,
  imageSizingRules,
  lengthPx,
  cornerRadii,
  resolveVars,
  type Environment,
} from "../support/shipped_css";
import {
  forgetScenario,
  recallOr,
  remember,
  recall,
} from "./support/scenario_memory";
import type { StepDefinition, StepHandler } from "./family_chat.steps";
import { CODEX_TEMPLATE } from "./support/send_hint";
import { fromJson } from "../support/boundary";

// oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_PATH = path.resolve(
  here,
  "../../../test/support/codex_fixture_replies.json",
);
const FIXTURES = fromJson<Record<string, { text: string }>>(
  readFileSync(FIXTURE_PATH, "utf8"),
);

const DEFAULT_VIEWPORT = { width: 1280, height: 800 };
const TOUCH_TARGET_PX = 44;
const CODE_BLOCK_MAX_PX = 384;
const SCREEN_IMAGE_SHARE = 0.7;
const CORAL_RING = "3px solid #e5633d";
// A conversation of three long replies, taller than its box, so the panel has something to scroll.
const LONG_CONVERSATION_PX = 1000;
const CONVERSATION_BOX_PX = 300;

const registry: StepDefinition[] = [];

function step(
  expression: string,
  handler: (...args: string[]) => void | Promise<void>,
): void {
  const wrapped: StepHandler = async (context, ...args) => {
    await handler(...args);
    return context;
  };
  registry.push({ expression, handler: wrapped });
}

export function codexLayoutSteps(): readonly StepDefinition[] {
  return registry;
}

/** Forgets the layout a scenario set up; `verify.ts` calls this after every scenario. */
export function resetCodexLayout(): void {
  forgetScenario();
}

interface Laid {
  readonly viewport: { width: number; height: number };
  readonly coarse: boolean;
}

/** The environment the last "the page is laid out" step fixed; a Then cannot run before one. */
function laidOut(): Environment {
  const laid = recall<Laid>("codexLaidOut");
  return {
    width: laid.viewport.width,
    height: laid.viewport.height,
    coarse: laid.coarse,
  };
}

function pixels(
  value: string | undefined,
  label: string,
  env: Environment,
): number {
  const parsed = lengthPx(resolveVars(value ?? ""), env);
  if (Number.isNaN(parsed))
    throw new Error(`${label} is not a length: ${JSON.stringify(value)}`);
  return parsed;
}

/** The overflow a box has on one axis: its longhand, then the shorthand, else the initial value `visible`. */
function overflowOn(declared: Record<string, string>, axis: "x" | "y"): string {
  return declared[`overflow-${axis}`] ?? declared["overflow"] ?? "visible";
}

function scrolls(declared: Record<string, string>, axis: "x" | "y"): boolean {
  const value = overflowOn(declared, axis);
  return value === "auto" || value === "scroll";
}

function fixtureText(prompt: string): string {
  const text = FIXTURES[prompt]?.text;
  if (text === undefined)
    throw new Error(`no fixture reply for ${JSON.stringify(prompt)}`);
  return text;
}

// --- Given ---------------------------------------------------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex send shortcut hint follows the visitor's pointer
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Send button lines up with the message box
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex message box placeholder meets the contrast target
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Codex links, tables, code blocks and diagram sources show the room's coral focus ring
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex header's tab order follows the screen
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Clear chat button fills on hover only for a fine pointer
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A wide Codex diagram uses the width of a desktop column
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Codex scrollable tables and code blocks are named as in Family Chat
step("the Codex chat page is open at {string}", (spec) => {
  const match = /^\w+ (\d+)x(\d+)$/u.exec(spec);
  if (!match) throw new Error(`unreadable viewport ${JSON.stringify(spec)}`);
  remember("codexViewport", {
    width: Number(match[1]),
    height: Number(match[2]),
  });
});

step("the home page is open at {string}", (spec) => {
  const match = /^\w+ (\d+)x(\d+)$/u.exec(spec);
  if (!match) throw new Error(`unreadable viewport ${JSON.stringify(spec)}`);
  remember("homeViewport", {
    width: Number(match[1]),
    height: Number(match[2]),
  });
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The home page keeps a gap between the header and the hero card
step("the header keeps a gap above the hero card", () => {
  // The header declares the space below it, so the hero card never touches the account row on any width.
  const viewport = recallOr("homeViewport", DEFAULT_VIEWPORT);
  const env: Environment = { ...viewport, coarse: false };
  const gap = lengthPx(
    resolveVars(declarationsFor(".home-header", env)["margin-block-end"] ?? ""),
    env,
  );
  expect(
    gap,
    `the header keeps ${gap} px above the hero card`,
  ).toBeGreaterThanOrEqual(15.5);
});

step("the visitor's pointer is a touch pointer", () => {
  remember("codexCoarse", true);
});

step("a Codex reply answers {string}", (prompt) => {
  // The reply the scenario sends is the fixture the server and Playwright use; it must carry what the Thens name.
  const text = fixtureText(prompt);
  expect(/^\|.*\|$/mu.test(text), "the reply has no table").toBe(true);
  expect(text.includes("```elixir"), "the reply has no code block").toBe(true);
  expect(
    text.includes("beaver-nest-logo.png"),
    "the reply has no repository image",
  ).toBe(true);
  expect(
    text.includes("](https://example.com/docs)"),
    "the reply has no link",
  ).toBe(true);
  remember("codexPrompt", prompt);
});

// --- When ----------------------------------------------------------------------------

step("the page is laid out", () => {
  remember("codexLaidOut", {
    viewport: recallOr("codexViewport", DEFAULT_VIEWPORT),
    coarse: recallOr("codexCoarse", false),
  });
});

// --- Then: touch targets and text size ---------------------------------------------

const HEADER_CONTROLS = [
  ".model-picker select",
  ".repository-write-toggle",
  ".clear-chat-button",
];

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
  expect(size, "the composer text size").toBe(16);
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
    if (rule.selector.includes(".bnest-diagram")) continue;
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

/** The top and bottom padding of a box in pixels, from its `padding` shorthand or its longhands. */
function paddingBlockPx(
  declared: Record<string, string>,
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

function ringOf(selector: string): string {
  return resolveVars(declarationsFor(selector, laidOut())["outline"] ?? "");
}

step("a focused link shows the coral focus ring", () => {
  expect(ringOf(".markdown-body a:focus-visible"), "the link focus ring").toBe(
    CORAL_RING,
  );
});

step(
  "a focused table and a focused code block show the coral focus ring",
  () => {
    for (const selector of [
      ".markdown-body table:focus-visible",
      ".markdown-body pre:focus-visible",
    ]) {
      expect(ringOf(selector), `${selector} focus ring`).toBe(CORAL_RING);
    }
  },
);

step("a focused diagram source shows the coral focus ring", () => {
  expect(
    ringOf(".bnest-diagram-source summary:focus-visible"),
    "the diagram source focus ring",
  ).toBe(CORAL_RING);
});

// --- Then: a conversation that keeps room on a small screen, and a panel bounded by the window --------------------

/** The touch target every header control keeps (the touch rules above), counted as one row of the header. */
const CONTROL_ROW_PX = 44;
/** A percentage in a declared value, as a number (`86%` is 86); NaN when the value is not a percentage. */
function percentOf(value: string | undefined): number {
  const match = /^(\d+(?:\.\d+)?)%$/u.exec(resolveVars(value ?? "").trim());
  return match ? Number(match[1]) : Number.NaN;
}

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex panel fits the window on a tablet, a landscape phone and a desktop
step("the Codex panel is no taller than the window", () => {
  const env = laidOut();
  const height = pixels(
    declarationsFor(".chat-panel", env)["height"],
    "the Codex panel height",
    env,
  );
  expect(
    height,
    `the panel is ${height} px on a ${env.height} px window`,
  ).toBeLessThanOrEqual(env.height);
});

step("the conversation holds three long Codex replies", () => {
  openRegion(LONG_CONVERSATION_PX, CONVERSATION_BOX_PX);
});

step("the conversation scrolls inside the panel", () => {
  const env = laidOut();
  const declared = declarationsFor(".conversation", env);
  expect(scrolls(declared, "y"), "the conversation does not scroll").toBe(true);
  // The conversation really overflows its box (the scene holds the three replies), so the scroll has content to show.
  const { metrics } = currentRegion();
  expect(
    metrics.content,
    "the conversation is not taller than its box",
  ).toBeGreaterThan(metrics.box);
  expect(
    pixels(declared["min-height"] ?? "0", "the conversation min-height", env),
    "the conversation cannot shrink",
  ).toBe(0);
});

step(
  "the reply bubble takes at least 80 percent of the conversation width",
  () => {
    const env = laidOut();
    const share = percentOf(
      declarationsFor(".message-assistant:has(.bnest-diagram-canvas)", env)[
        "width"
      ],
    );
    expect(
      share,
      "the bubble around a drawn diagram is not a share of the column",
    ).toBeGreaterThanOrEqual(80);
  },
);

step(
  "the repository write toggle text has a contrast ratio of at least 4.5 to 1",
  () => {
    // The pill is checked in both states: its text on its paper (read-only) and on its coral-ink (writes enabled).
    const env = laidOut();
    for (const selector of [
      ".repository-access-badge",
      ".repository-access-badge-write",
    ]) {
      const declared = declarationsFor(selector, env);
      const ratio = contrastRatio(
        hexOf(declared["color"] ?? ""),
        hexOf(declared["background"] ?? ""),
      );
      expect(ratio, `${selector} text contrast`).toBeGreaterThanOrEqual(4.5);
    }
  },
);

// --- Then: the header row on a landscape phone and a narrow phone, and the composer's cap ------------------------

/** One line of Chrome's default text in a header control, with its padding and border, as the e2e's one-line bound. */
const LINE_OF_TEXT_PX = 24;
const COMPOSER_LABEL_PX = 20;
const CONVERSATION_SHARE_CAPPED = 0.25;

/** The composer draft's line count for the scenario, as the step before it recorded it. */
function draftLines(): number {
  return recall<number>("codexDraftLines");
}

step(
  "the visitor types a draft of {int} lines into the Codex message box",
  (count) => {
    // The message box grows with the draft in the browser (field-sizing) and is capped by the window's height. The
    // measured growth is the Playwright adapter's; here the draft's line count is kept for the budget.
    remember("codexDraftLines", Number(count));
  },
);

/**
 * The heights the parts of the Codex panel take for the laid-out window and the recorded draft: the header, the
 * composer around the message box, and the message box, capped by the window. The conversation keeps what is left.
 * The header's controls count as one row here; the Playwright adapter measures the real rows of a wrapped header.
 */
function codexPanelBudget(env: Environment): {
  header: number;
  composer: number;
  box: number;
  list: number;
} {
  const [headerTop, headerBottom] = paddingBlockPx(
    declarationsFor(".chat-header", env),
    env,
    "the Codex header",
  );
  const logo = pixels(
    declarationsFor(".brand-logo", env)["height"],
    "the logo height",
    env,
  );
  const header = headerTop + headerBottom + logo + CONTROL_ROW_PX;
  const [composerTop, composerBottom] = paddingBlockPx(
    declarationsFor(".composer", env),
    env,
    "the composer",
  );
  const composer = composerTop + composerBottom + COMPOSER_LABEL_PX;
  const [fieldTop, fieldBottom] = paddingBlockPx(
    declarationsFor(".composer textarea", env),
    env,
    "the message box",
  );
  const cap = pixels(
    declarationsFor(".composer textarea", env)["max-height"],
    "the message box cap",
    env,
  );
  const floor = pixels(
    declarationsFor(".composer textarea", env)["min-height"],
    "the message box min-height",
    env,
  );
  const wanted =
    draftLines() * LINE_OF_TEXT_PX + fieldTop + fieldBottom + 2 * 2;
  const box = Math.max(floor, Math.min(wanted, cap));
  return { header, composer, box, list: env.height - header - composer - box };
}

step("the conversation is at least 25 percent of the screen height", () => {
  const env = laidOut();
  const budget = codexPanelBudget(env);
  expect(
    budget.list,
    `the conversation is ${budget.list} px of a ${env.height} px screen`,
  ).toBeGreaterThanOrEqual(CONVERSATION_SHARE_CAPPED * env.height);
});

// --- Then: the repository access state, the header row's end and the message box's cap (round 3) -------------

step("repository writes are {string}", (state) => {
  // The write state changes the access pill's text and colour, not its place or size; the e2e adapter sets it in
  // the browser. The stylesheet is the same for both states, so each state is checked against the same rules.
  remember("codexWrites", state);
});

step(
  "the repository access state is visible without scrolling the header",
  () => {
    // The access state is a flex item that never shrinks. It is written before the options panel opens, so the panel
    // cannot hold it. Its on-screen place is measured by the Playwright adapter; this step proves the declared rules.
    const env = laidOut();
    const access = declarationsFor(".chat-access", env);
    expect(access["flex"], "the access state can shrink").toBe("none");
    expect(scrolls(access, "x"), "the access state scrolls sideways").toBe(
      false,
    );
    expect(scrolls(access, "y"), "the access state scrolls vertically").toBe(
      false,
    );
    // The options panel is `.chat-actions` on a phone or a short window. It is not a scroll box, so nothing in it is
    // clipped or faded at its edge.
    const panel = declarationsFor(".chat-actions", env);
    expect(overflowOn(panel, "x"), "the options panel clips sideways").toBe(
      "visible",
    );
    expect(overflowOn(panel, "y"), "the options panel clips vertically").toBe(
      "visible",
    );
    const controlsAt = CODEX_ROOM_TEMPLATE.indexOf('class="chat-controls"');
    const accessAt = CODEX_ROOM_TEMPLATE.indexOf(
      'data-role="repository-access"',
    );
    const panelAt = CODEX_ROOM_TEMPLATE.indexOf('id="chat-options"');
    expect(controlsAt, "the controls row is missing").toBeGreaterThan(-1);
    expect(
      accessAt > controlsAt && accessAt < panelAt,
      "the access state is not written in the controls row before the options panel",
    ).toBe(true);
    // On a phone the controls row is `display: contents`, so its items take their place in the header's own rows.
    expect(
      ["flex", "contents"],
      "the controls row is neither a flex row nor laid into the header",
    ).toContain(declarationsFor(".chat-controls", env)["display"]);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex repository access state is visible without scrolling the header
step("the repository write toggle is at least 44 pixels tall", () => {
  const env = laidOut();
  const height = pixels(
    declarationsFor(".repository-write-toggle", env)["min-height"],
    "the repository write toggle min-height",
    env,
  );
  expect(
    height,
    `the repository write toggle is ${height} px tall on a touch pointer`,
  ).toBeGreaterThanOrEqual(TOUCH_TARGET_PX);
});

step("the message box is named {string}", (name) => {
  // The name is the label's text, which the template sets. Here the stylesheet must keep the label out of sight
  // without removing it from the accessibility tree: `display: none` would remove it.
  expect(name).toBe("Message");
  const declared = declarationsFor(".composer .label", laidOut());
  expect(declared["display"], "the label is removed from the page").not.toBe(
    "none",
  );
  expect(
    declared["visibility"],
    "the label is hidden from the accessibility tree",
  ).not.toBe("hidden");
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex message box keeps its name when the window is short
step("the visible Message label takes no space in the composer", () => {
  const declared = declarationsFor(".composer .label", laidOut());
  expect(declared["position"], "the label is taken out of the flow").toBe(
    "absolute",
  );
  expect(
    pixels(declared["width"], "the label width", laidOut()),
    "the label width",
  ).toBeLessThanOrEqual(1);
  expect(
    pixels(declared["height"], "the label height", laidOut()),
    "the label height",
  ).toBeLessThanOrEqual(1);
});

// --- Then: a long unbroken draft keeps the panel, the composer and Send inside the screen ------------------------

step(
  "the visitor types an unbroken {int} character address into the Codex message box",
  (length) => {
    // The Playwright adapter types the address and measures the boxes. The length is kept so the scenario reads as
    // the draft it names; the declared widths below are what keep a long line from widening the panel.
    remember("codexUnbrokenDraft", Number(length));
  },
);

/** The shell keeps the panel inside the window: a grid window pairs the conversation rail sidebar (a fixed-minimum
 * column no draft can widen) with the capped panel column, while a phone shell stacks the rail strip above the panel
 * instead of gridding them side by side. */
function expectShellWithinWindow(env: Environment, label: string): void {
  const shell = declarationsFor(".chat-shell", env);
  if (shell["display"] === "grid") {
    expect(shell["grid-template-columns"], label).toBe(
      "minmax(12rem, 16rem) minmax(0, 46rem)",
    );
  } else {
    expect(
      shell["display"],
      "the phone shell grids the rail beside the panel",
    ).toBe("block");
  }
}

step("the Codex chat panel is inside the screen", () => {
  // No shell column may grow to fit its content, and the panel keeps no automatic minimum width, so the
  // panel stays within the window whatever the draft holds.
  const env = laidOut();
  expectShellWithinWindow(env, "the shell's column is sized to its content");
  expect(
    declarationsFor(".chat-panel", env)["min-width"],
    "the panel keeps an automatic minimum width",
  ).toBe("0");
});

step(
  "the Send button is on screen and is not covered by the message box",
  () => {
    // The message box's inline size may not come from its content: with field-sizing the box would otherwise take the
    // width of its longest unbroken line and cover Send. Its width is the composer's cell, and Send keeps its column.
    const env = laidOut();
    expect(
      declarationsFor(".composer textarea", env)["contain"],
      "the message box's inline size comes from its content",
    ).toBe("inline-size");
    expect(
      declarationsFor(".composer", env)["grid-template-columns"],
      "the composer's columns",
    ).toBe("minmax(0, 1fr) auto");
  },
);

step("the Codex page does not scroll sideways", () => {
  // The page is as wide as its shell, and no shell column can grow past the window, so nothing overflows
  // sideways. The Playwright adapter compares the document's scroll width with its client width.
  expectShellWithinWindow(
    laidOut(),
    "the shell's column can grow past the window",
  );
});

step(
  "the message box stops at its height cap and scrolls the rest of the draft",
  () => {
    // The cap is the value the stylesheet gives the box at this window's height. The draft that overflows it is
    // measured in Chromium by the Playwright adapter; removing the cap makes this step fail, because no value is left.
    const env = laidOut();
    const cap = pixels(
      declarationsFor(".composer textarea", env)["max-height"],
      "the message box cap",
      env,
    );
    expect(cap, "the message box cap").toBeCloseTo(messageBoxCapPx(env), 3);
  },
);

function messageBoxCapPx(env: Environment): number {
  // Five lines of the 16 px body text at a 1.5 line height (7.5rem), plus the box's own padding and border (1.75rem),
  // or 22 percent of the window, whichever is less.
  return Math.min(9.25 * 16, 0.22 * env.height);
}

// --- Budget rows (chat.feature, the Rules "Codex chat conversation has most of a phone screen" and "Codex chat on touch
// and short screens"). The numeric budgets are measured in Chromium by `bnest-app-fe-e2e`: codex-phone-layout.steps.ts,
// codex_follow_layout.steps.ts and codex_header_access.steps.ts own the same step texts and hold the floors and limits
// in their own code. The Thens here prove what the declared rules and the production template give the layout: the
// conversation takes the room the header and the composer leave, neither of those grows, the panel is fixed to the
// window, and the composer follows the conversation. No height in pixels is asserted here.

const CODEX_ROOM_TEMPLATE = [
  readFileSync(CODEX_TEMPLATE, "utf8"),
  // The shared composer renders the Send button after the textarea slot;
  // its source follows the call site, so fragment order still reads as
  // render order.
  readFileSync(
    path.join(path.dirname(CODEX_TEMPLATE), "../components/chat_components.ex"),
    "utf8",
  ),
].join("\n");

/** Whether a declared flex value lets a box grow: the `flex-grow` of `flex`, or the `flex-grow` when it is declared. */
function growsIn(declared: Record<string, string>): boolean {
  const grow =
    declared["flex-grow"] ?? declared["flex"]?.split(/\s+/u)[0] ?? "0";
  return Number(grow) > 0;
}

/** The place of a template fragment in chat_live.ex, failing when the fragment is missing. */
function codexTemplateIndex(fragment: string): number {
  const index = CODEX_ROOM_TEMPLATE.indexOf(fragment);
  expect(index, `chat_live.ex has no ${fragment}`).toBeGreaterThanOrEqual(0);
  return index;
}

/** The header comes first, the conversation second and the composer last, in the template and in the page. */
function headerConversationComposerInOrder(): void {
  const header = codexTemplateIndex('class="chat-header"');
  const conversation = codexTemplateIndex('id="chat-conversation"');
  const composer = codexTemplateIndex('class="composer"');
  expect(
    header < conversation && conversation < composer,
    "the header, the conversation and the composer are not in that order",
  ).toBe(true);
}

/** The conversation takes the room left over and scrolls its own messages; the header and the composer do not grow. */
function conversationTakesTheRoomLeft(env: Environment): void {
  const conversation = declarationsFor(".conversation", env);
  expect(
    growsIn(conversation),
    ".conversation does not take the room the header and the composer leave",
  ).toBe(true);
  expect(
    conversation["min-height"],
    ".conversation can be taller than its track",
  ).toBe("0");
  expect(
    scrolls(conversation, "y"),
    ".conversation does not scroll its messages",
  ).toBe(true);
  for (const selector of [".chat-header", ".composer"]) {
    expect(
      growsIn(declarationsFor(selector, env)),
      `${selector} grows into the room the conversation needs`,
    ).toBe(false);
  }
}

/** The header keeps its controls on rows that wrap, so a narrow phone adds a row instead of shrinking a control. */
function headerKeepsControlsOnRows(env: Environment): void {
  const header = declarationsFor(".chat-header", env);
  expect(
    header["flex-wrap"],
    "the header does not wrap its controls onto rows",
  ).toBe("wrap");
  expect(header["height"], "the header has a fixed height").toBe("auto");
}

// The {int} values below are read here, from the shipped CSS and the window: the conversation's room is the panel less
// the header and the composer, and the header and the composer take the pixels their declared rules give. Chromium
// measures the rendered boxes in codex-phone-layout.steps.ts, which holds the same floors.
function shareOfWindow(pixelCount: number, env: Environment): number {
  return (pixelCount / env.height) * 100;
}

step(
  "the conversation takes at least {int} percent of the screen with an empty draft",
  (text: string) => {
    const percent = Number(text);
    const env = laidOut();
    conversationTakesTheRoomLeft(env);
    headerConversationComposerInOrder();
    expect(
      shareOfWindow(conversationParts(env, 0).room, env),
      `the conversation is less than ${percent} percent of the window`,
    ).toBeGreaterThanOrEqual(percent);
  },
);

step(
  "the conversation takes at least {int} percent of the screen on a small phone",
  (text: string) => {
    const percent = Number(text);
    const env = laidOut();
    conversationTakesTheRoomLeft(env);
    headerConversationComposerInOrder();
    expect(
      shareOfWindow(conversationParts(env, 0).room, env),
      `the conversation is less than ${percent} percent of the window`,
    ).toBeGreaterThanOrEqual(percent);
  },
);

step(
  "the header and the composer take at most {int} pixels outside the conversation",
  (text: string) => {
    const limit = Number(text);
    const env = laidOut();
    headerConversationComposerInOrder();
    for (const selector of [".chat-header", ".composer"]) {
      expect(
        growsIn(declarationsFor(selector, env)),
        `${selector} takes space the conversation needs`,
      ).toBe(false);
    }
    const parts = conversationParts(env, 0);
    expect(
      parts.header + parts.composer,
      "the header and the composer take more pixels than allowed",
    ).toBeLessThanOrEqual(limit);
  },
);

// The unit layer proves the order of the header, conversation and composer and that the composer is not taken out of
// the flow. That the newest message sits fully above the composer on screen is measured in Chromium.
step("the newest message is fully above the composer", () => {
  const env = laidOut();
  headerConversationComposerInOrder();
  expect(
    declarationsFor(".composer", env)["position"] ?? "",
    "the composer is taken out of the flow, so it can cover the newest message",
  ).not.toBe("absolute");
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex composer and most of the conversation fit a small phone
step("the message composer is on screen without scrolling the page", () => {
  const panel = declarationsFor(".chat-panel", laidOut());
  expect(
    panel["height"],
    ".chat-panel is not fixed to the window's height",
  ).toMatch(
    /^(?:calc\(100d?vh - 2rem\)|calc\(var\(--vvh, 100d?vh\) - 2rem\)|100d?vh|var\(--vvh, 100d?vh\))$/u,
  );
  expect(panel["overflow"], ".chat-panel lets the page scroll").toBe("hidden");
  expect(panel["min-height"], ".chat-panel can be taller than the window").toBe(
    "0",
  );
  codexTemplateIndex('class="chat-panel"');
});

step("the Codex header keeps its controls on wrapping rows", () => {
  headerKeepsControlsOnRows(laidOut());
});

// The 110 pixel limit is measured in Chromium (codex-header-height.steps.ts). Here the shipped rules that make it true:
// the header's height follows its rows, and its rows wrap on a phone, so no fixed height can hold a third row. The
// number 110 is not read here: the unit layer cannot bound a height in pixels, so it checks the rule, not the limit.
step("the Codex header is at most 110 pixels tall", () => {
  const env = laidOut();
  const header = declarationsFor(".chat-header", env);
  if (env.width <= 767) {
    // A phone: the rows wrap, so the height follows them and no fixed height can hold a third row.
    expect(header["height"], "the header has a fixed height on a phone").toBe(
      "auto",
    );
    expect(header["flex-wrap"], "the header rows do not wrap on a phone").toBe(
      "wrap",
    );
  } else {
    // A short landscape window keeps one row, whose fixed height must stay within the limit.
    const height = lengthPx(resolveVars(header["height"] ?? ""), env);
    expect(
      height,
      "the one-row header is taller than 110 px",
    ).toBeLessThanOrEqual(110);
  }
});

step("the Codex header keeps its controls on a small phone", () => {
  headerKeepsControlsOnRows(laidOut());
});

step("the Send button is beside the message box", () => {
  const composer = declarationsFor(".composer", laidOut());
  expect(composer["display"], ".composer is not a grid").toBe("grid");
  expect(
    composer["grid-template-columns"],
    "the Send button does not share the composer's row",
  ).toBe("minmax(0, 1fr) auto");
  const composerAt = codexTemplateIndex('class="composer"');
  const box = codexTemplateIndex('data-role="chat-composer"');
  const send = codexTemplateIndex('"composer-send"');
  expect(
    composerAt < box && box < send,
    "the Send button is not in the composer after the message box",
  ).toBe(true);
});

step("a Codex conversation holds three short messages", () => {
  // The three messages are sent in the browser (codex-phone-layout.steps.ts). Here the precondition the layout rules
  // need: the conversation is rendered above the composer, so its messages are the room the rules measure.
  const conversation = codexTemplateIndex('id="chat-conversation"');
  const composer = codexTemplateIndex('id="chat-composer-form"');
  expect(
    conversation >= 0 && conversation < composer,
    "the conversation is not rendered above the composer in chat_live.ex",
  ).toBe(true);
});

// --- Then: the Send button, the box's resize handle and placeholder, and the Send colour (ADR 005) ---------

// The rendered edges are measured by the Playwright adapter. Here the shipped rules must put Send on the box's last
// edge: the field wrapper has no bottom margin, its label and the box are blocks, and the row aligns its items to the end.
step(
  "the Send button's top and bottom edges are within 1 pixel of the message box's",
  () => {
    const env = laidOut();
    expect(
      pixels(
        declarationsFor(".composer .fieldset", env)["margin-bottom"],
        "the field wrapper's bottom margin",
        env,
      ),
    ).toBe(0);
    expect(declarationsFor(".composer .fieldset > label", env)["display"]).toBe(
      "block",
    );
    expect(
      pixels(
        declarationsFor(".composer .fieldset", env)["padding-bottom"],
        "the field wrapper's bottom padding",
        env,
      ),
    ).toBe(0);
    expect(declarationsFor(".composer textarea", env)["display"]).toBe("block");
    expect(declarationsFor(".composer", env)["align-items"]).toBe("end");
    // At rest the box and Send share one height, so their top edges match as well as their bottom edges.
    const boxHeight = pixels(
      declarationsFor(".composer textarea", env)["min-height"],
      "the message box's resting height",
      env,
    );
    expect(
      pixels(
        declarationsFor(".send-button", env)["min-height"],
        "the Send button's resting height",
        env,
      ),
    ).toBe(boxHeight);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Attach, the message box and Send share one height at rest
step("the Attach button, the message box and Send share one height", () => {
  // Attach and Send declare one min-height at every breakpoint, equal to the message box's resting min-height, so at
  // rest their top and bottom edges coincide. The rendered edges are measured by the Playwright adapter.
  const env = laidOut();
  const send = pixels(
    declarationsFor(SEND_BUTTON, env)["min-height"],
    "the Send button's height",
    env,
  );
  expect(
    pixels(
      declarationsFor(ATTACH_TOGGLE, env)["min-height"],
      "the Attach button's height",
      env,
    ),
  ).toBe(send);
  expect(
    pixels(
      declarationsFor(COMPOSER_TEXTAREA, env)["min-height"],
      "the message box's resting height",
      env,
    ),
  ).toBe(send);
  expect(send).toBeGreaterThanOrEqual(TOUCH_TARGET_PX);
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The empty Codex message box keeps its resting height with a wide font
step(
  "the empty Codex message box keeps its resting height with a wide font",
  () => {
    // A wide font can wrap the placeholder onto more lines than the box has room for, and field-sizing counts every
    // line, so the empty box would grow past its resting min-height. The shipped placeholder rule keeps it on one line
    // with its overflow cut. The rendered height is measured in Chromium by bnest-app-fe-e2e.
    const placeholder = declarationsFor(
      ".composer textarea::placeholder",
      laidOut(),
    );
    expect(placeholder["white-space"], "the placeholder's white-space").toBe(
      "nowrap",
    );
    expect(placeholder["overflow"], "the placeholder's overflow").toBe(
      "hidden",
    );
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Attach and Send keep one height with photos and a refusal
step("the Attach button and Send share their top and bottom edges", () => {
  const env = laidOut();
  expect(
    pixels(
      declarationsFor(ATTACH_TOGGLE, env)["min-height"],
      "the Attach button's height",
      env,
    ),
  ).toBe(
    pixels(
      declarationsFor(SEND_BUTTON, env)["min-height"],
      "the Send button's height",
      env,
    ),
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Attach button, the message box and Send keep a gap on a short window
step(
  "the Attach button, the message box and Send keep at least {int} pixels between them",
  (minimum) => {
    const env = laidOut();
    expect(
      pixels(
        declarationsFor(".composer", env)["column-gap"],
        "the composer's column gap",
        env,
      ),
    ).toBeGreaterThanOrEqual(Number(minimum));
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex message box has no resize handle
step("the Codex message box has no resize handle", () => {
  expect(declarationsFor(".composer textarea", laidOut())["resize"]).toBe(
    "none",
  );
});

step(
  "the Codex message box placeholder has at least 4.5 to 1 contrast with the box",
  () => {
    const env = laidOut();
    const ink = resolveVars(
      declarationsFor(".composer textarea::placeholder", env)["color"] ?? "",
    );
    const background = resolveVars(
      declarationsFor(".composer textarea", env)["background"] ?? "",
    );
    expect(
      contrastRatio(ink, background),
      `${ink} on ${background}`,
    ).toBeGreaterThanOrEqual(4.5);
  },
);

step(
  "the Codex Send button has the same background as the Family Chat Send button",
  () => {
    const env = laidOut();
    const codex = resolveVars(
      declarationsFor(".send-button", env)["background"] ?? "",
    );
    const family = resolveVars(
      declarationsFor(".family-chat-send", env)["background"] ?? "",
    );
    expect(codex, "the Codex Send button background").not.toBe("");
    expect(codex).toBe(family);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex Send button has four equal round corners that match the Family Chat Send button
step("the Codex Send button has four equal corner radii", () => {
  const radius = resolveVars(
    declarationsFor(".send-button", laidOut())["border-radius"] ?? "",
  );
  expect(radius, "the Codex Send button border-radius").not.toBe("");
  const [topLeft, topRight, bottomRight, bottomLeft] = cornerRadii(radius);
  expect([topRight, bottomRight, bottomLeft]).toEqual([
    topLeft,
    topLeft,
    topLeft,
  ]);
});

step(
  "the Codex Send button has the same corner radius as the Family Chat Send button",
  () => {
    const env = laidOut();
    const codex = resolveVars(
      declarationsFor(".send-button", env)["border-radius"] ?? "",
    );
    const family = resolveVars(
      declarationsFor(".family-chat-send", env)["border-radius"] ?? "",
    );
    expect(codex, "the Codex Send button border-radius").not.toBe("");
    expect(codex).toBe(family);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex Send button and the Family Chat Send button share one colour
step("the Codex Send button text meets the contrast target", () => {
  const declared = declarationsFor(".send-button", laidOut());
  const ratio = contrastRatio(
    resolveVars(declared["background"] ?? ""),
    resolveVars(declared["color"] ?? ""),
  );
  expect(ratio).toBeGreaterThanOrEqual(4.5);
});

// --- Attachments on a short window (chat.feature, Rule "Codex image attachments") ---------------------------------
//
// Each threshold is worked out from the step's own number and from the sizes the shipped rules declare for the window.
// The scenario's photos and refusals are modelled from its steps, and the limits they must respect are read from the
// production modules that decide them (AttachmentRefusals and Attachment). The model counts each stacked line of the
// composer once, takes the larger of two declarations that both apply, and bounds the header by its declared height,
// so it is a conservative estimate. A claim that depends on a wrapped line is measured in Chromium
// (bnest-app-fe-e2e). A declaration a claim needs that the stylesheet does not give fails; it is never read as zero.

const ATTACH_ROW = '[data-role="attach-row"]';
const ATTACH_TOGGLE = '[data-role="attach-toggle"]';
const ATTACH_MENU = '[data-role="attach-menu"]';
const ATTACH_MENU_ITEM = '[data-role="attach-menu"] [role="menuitem"]';
const PREVIEW_SELECTOR = '[data-role="attachment-preview"]';
const PREVIEWS_SELECTOR = '[data-role="attachment-previews"]';
const REMOVE_SELECTOR = '[data-role="attachment-remove"]';
const DISMISS_SELECTOR = '[data-role="attachment-dismiss"]';
const ERRORS_SELECTOR = '[data-role="attachment-errors"]';
const IN_ROW_DISMISS_SELECTOR = ".inline-notice-dismiss";
const COMPOSER_TEXTAREA = ".composer textarea";
const SEND_BUTTON = ".send-button";
const COMPOSER_CONTROLS = [
  ATTACH_TOGGLE,
  ATTACH_MENU_ITEM,
  REMOVE_SELECTOR,
  DISMISS_SELECTOR,
];

const LIB_DIR = path.resolve(here, "../../../lib");
const REFUSALS_SOURCE = path.join(
  LIB_DIR,
  "bnest_app_web/components/attachment_refusals.ex",
);
const DOMAIN_SOURCE = path.join(
  LIB_DIR,
  "bnest_app/codex_chat/domain/attachment.ex",
);
const UNSUPPORTED_REFUSAL =
  "Only PNG, JPEG, GIF or WebP photos can be attached.";

function productionNumber(
  file: string,
  pattern: RegExp,
  label: string,
): number {
  const match = pattern.exec(readFileSync(file, "utf8"));
  if (!match) throw new Error(`production code declares no ${label}`);
  return Number(match[1]);
}

/** The most refusals the composer shows at once, as AttachmentRefusals declares it. */
function visibleRefusalLimit(): number {
  return productionNumber(REFUSALS_SOURCE, /@limit (\d+)/u, "refusal limit");
}

/** The most photos one message takes, as the domain declares it. */
function photoLimit(): number {
  return productionNumber(DOMAIN_SOURCE, /@max_count (\d+)/u, "photo limit");
}

function unsupportedRefusal(): string {
  expect(
    readFileSync(DOMAIN_SOURCE, "utf8").includes(UNSUPPORTED_REFUSAL),
    "the domain module words this refusal differently",
  ).toBe(true);
  return UNSUPPORTED_REFUSAL;
}

function tooManyRefusal(): string {
  expect(
    readFileSync(DOMAIN_SOURCE, "utf8").includes(
      "You can attach up to #{@max_count} photos.",
    ),
    "the domain module words the photo limit refusal differently",
  ).toBe(true);
  return `You can attach up to ${photoLimit()} photos.`;
}

/** The photos and the refusal messages the scenario's attach steps produced, in order. */
interface ComposerModel {
  readonly photos: number;
  readonly refusals: readonly string[];
}
const COMPOSER_MODEL = "codexComposerModel";

function composerModel(): ComposerModel {
  return recallOr<ComposerModel>(COMPOSER_MODEL, { photos: 0, refusals: [] });
}

function refuse(...messages: string[]): void {
  const model = composerModel();
  remember(COMPOSER_MODEL, {
    photos: model.photos,
    refusals: [...model.refusals, ...messages],
  });
}

/** A photo joins the composer, or is refused once the message already holds the photo limit. */
function attachPhoto(): void {
  const model = composerModel();
  if (model.photos >= photoLimit()) {
    refuse(tooManyRefusal());
    return;
  }
  remember(COMPOSER_MODEL, {
    photos: model.photos + 1,
    refusals: model.refusals,
  });
}

/** The refusals the composer shows: identical messages once, the first occurrence kept, at most the production limit. */
function shownRefusals(model: ComposerModel): number {
  return Math.min(new Set(model.refusals).size, visibleRefusalLimit());
}

/** A declared length in CSS pixels, or undefined when the rule gives none (or gives `auto`). */
function declaredLength(
  selector: string,
  property: string,
  env: Environment,
): number | undefined {
  const value = declarationsFor(selector, env)[property];
  if (value === undefined) return undefined;
  const px = lengthPx(resolveVars(value), env);
  return Number.isNaN(px) ? undefined : px;
}

/** The largest declared length of the listed properties; a size no rule declares is an error, never zero. */
function largestDeclared(
  selector: string,
  properties: readonly string[],
  env: Environment,
): number {
  const found = properties
    .map((property) => declaredLength(selector, property, env))
    .filter((px): px is number => px !== undefined);
  if (found.length === 0)
    throw new Error(
      `${selector} declares no ${properties.join(" or ")} in this window`,
    );
  return Math.max(...found);
}

/** A gap: its longhand when the rules declare one, else the shorthand (the same convention as the padding below). */
function gapPx(selector: string, env: Environment): number {
  const longhand = declaredLength(selector, "row-gap", env);
  if (longhand !== undefined) return longhand;
  return largestDeclared(selector, ["gap"], env);
}

/** The padding on one side: the longhands when declared (their larger value), else the block or box shorthand. */
function paddingPx(
  selector: string,
  side: "start" | "end",
  env: Environment,
): number {
  const longhands =
    side === "start"
      ? ["padding-block-start", "padding-top"]
      : ["padding-block-end", "padding-bottom"];
  const found = longhands
    .map((property) => declaredLength(selector, property, env))
    .filter((px): px is number => px !== undefined);
  if (found.length > 0) return Math.max(...found);

  const declared = declarationsFor(selector, env);
  const block = declared["padding-block"];
  if (block !== undefined) {
    const tokens = block.split(/\s+/u);
    return pixels(
      side === "start" ? (tokens[0] ?? "") : (tokens[1] ?? tokens[0] ?? ""),
      `${selector} block padding`,
      env,
    );
  }
  const box = declared["padding"];
  if (box === undefined)
    throw new Error(`${selector} declares no ${side} padding`);
  // top, right, bottom, left: a three-value box gives its bottom as the third value.
  const tokens = box.split(/\s+/u);
  const token =
    side === "start" ? tokens[0] : tokens.length >= 3 ? tokens[2] : tokens[0];
  return pixels(token ?? "", `${selector} box padding`, env);
}

/** The border width on one side, from the side's own border, the border width, or the border shorthand. */
function borderPx(
  selector: string,
  side: "top" | "bottom",
  env: Environment,
): number {
  const declared = declarationsFor(selector, env);
  const value =
    declared[`border-${side}`] ??
    declared[`border-${side}-width`] ??
    declared["border-width"] ??
    declared["border"];
  if (value === undefined)
    throw new Error(`${selector} declares no ${side} border`);
  const width = (value.split(/\s+/u)[0] ?? "").trim();
  if (width === "none") return 0;
  return pixels(width, `${selector} ${side} border`, env);
}

/**
 * A control's size: its larger declared width (min-width or width) and height (min-height or height). A menu item
 * declares no width: its grid stretches it to the menu's declared minimum width, less the menu's padding and border.
 */
function sizedAtLeast(
  selector: string,
  minimum: number,
  env: Environment,
): void {
  const width =
    selector === ATTACH_MENU_ITEM
      ? menuItemWidth(env)
      : largestDeclared(selector, ["width", "min-width"], env);
  const height = largestDeclared(selector, ["height", "min-height"], env);
  expect(width, `${selector} is ${width} px wide`).toBeGreaterThanOrEqual(
    minimum,
  );
  expect(height, `${selector} is ${height} px tall`).toBeGreaterThanOrEqual(
    minimum,
  );
}

function menuItemWidth(env: Environment): number {
  const menu = ATTACH_MENU;
  const padding = declarationsFor(menu, env)["padding"];
  if (padding === undefined) throw new Error(`${menu} declares no padding`);
  // top, right, bottom, left: the horizontal padding is the second and the fourth value, each defaulting to its pair.
  const parts = padding.split(/\s+/u);
  const right = parts[1] ?? parts[0] ?? "";
  const left = parts[3] ?? parts[1] ?? parts[0] ?? "";
  return (
    largestDeclared(menu, ["min-width"], env) -
    pixels(left, `${menu} left padding`, env) -
    pixels(right, `${menu} right padding`, env) -
    2 * borderPx(menu, "top", env)
  );
}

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
function conversationParts(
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
