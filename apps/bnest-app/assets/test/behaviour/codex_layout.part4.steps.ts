import { expect } from "vitest";
import { declarationsFor } from "../support/shipped_css";
import type { Environment } from "../support/shipped_css";
import { remember } from "./support/scenario_memory";
import { paddingBlockPx } from "./codex_layout.part2.steps";
import {
  TOUCH_TARGET_PX,
  laidOut,
  overflowOn,
  pixels,
  scrolls,
  step,
} from "./codex_layout.part1.steps";
import {
  COMPOSER_LABEL_PX,
  CONTROL_ROW_PX,
  CONVERSATION_SHARE_CAPPED,
  LINE_OF_TEXT_PX,
  draftLines,
} from "./codex_layout.part3.steps";
import { CODEX_ROOM_TEMPLATE } from "./codex_layout.part5.steps";

/** The message box's top and bottom borders, 2 px each. */
const FIELD_BORDERS_PX = 4;

/**
 * The heights the parts of the Codex panel take for the laid-out window and the recorded draft: the header, the
 * composer around the message box, and the message box, capped by the window. The conversation keeps what is left.
 * The header's controls count as one row here; the Playwright adapter measures the real rows of a wrapped header.
 * @param {Environment} env - The viewport the page is laid out for.
 * @returns {{ header: number; composer: number; box: number; list: number }} The heights of the panel's parts.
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
    draftLines() * LINE_OF_TEXT_PX + fieldTop + fieldBottom + FIELD_BORDERS_PX;
  const box = Math.max(floor, Math.min(wanted, cap));
  return { box, composer, header, list: env.height - header - composer - box };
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
