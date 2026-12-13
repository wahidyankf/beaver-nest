import { expect } from "vitest";
import { currentRegion, openRegion } from "./support/scroll_scene";
import {
  contrastRatio,
  declarationsFor,
  hexOf,
  resolveVars,
  type Environment,
} from "../support/shipped_css";
import { remember, recall } from "./support/scenario_memory";
import {
  CONVERSATION_BOX_PX,
  CORAL_RING,
  LONG_CONVERSATION_PX,
  TOUCH_TARGET_PX,
  laidOut,
  overflowOn,
  pixels,
  scrolls,
  step,
} from "./codex_layout.part1.steps";
import { CODEX_ROOM_TEMPLATE } from "./codex_layout.part3.steps";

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
