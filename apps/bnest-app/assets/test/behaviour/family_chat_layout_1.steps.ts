import { asDouble } from "../support/boundary";
import { readFileSync } from "node:fs";
import { expect } from "vitest";
import { activePage, device, isRendered } from "./support/browser_room";
import {
  contrastRatio,
  declarationsFor,
  resolveVars,
} from "../support/shipped_css";
import { hasRegion, settle, shrinkRegion } from "./support/scroll_scene";
import { FAMILY_TEMPLATE } from "./support/send_hint";
import {
  RESTING_COMPOSER_PX,
  composerGeometry,
  composerHeight,
  environment,
  numberOf,
  step,
} from "./family_chat_layout_support";
import { TEXT_CONTRAST_MIN } from "../support/wcag_contrast";

/** Both block margins, both side insets, or both vertical edges: a box has two of each. */
const BOTH_SIDES = 2;
/** A percentage of a whole. */
const PERCENT = 100;
/** The least share of the viewport width a message may take on a narrow phone. */
const MESSAGE_WIDTH_MIN_SHARE = 0.8;
/** The resting composer holds two lines; the cap holds five. */
const RESTING_LINES = 2;
const CAP_LINES = 5;
/** Half a pixel: the rounding a declared length may lose when it is laid out. */
const HALF_PX = 0.5;
/** The most of a short window's height the composer may take. */
const COMPOSER_HEIGHT_MAX_SHARE = 0.22;

// --- Rule: Responsive and accessible presentation -------------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The conversation keeps room on a short screen
step("the conversation list is at least half the viewport height", () => {
  // The compact header applies at this viewport: one line, and the brand's text subline hidden. The list's share of
  // the height follows from that header; the measured share is the Playwright adapter's.
  const env = environment();
  const header = declarationsFor(".family-chat-header", env);
  expect(
    header["flex-wrap"],
    "the header wraps to a second line on a short screen",
  ).toBe("nowrap");
  const subline = declarationsFor(".family-chat-brand > span:last-child", env);
  expect(
    subline["display"],
    "the brand subline stays visible on a short screen",
  ).toBe("none");
});

step("the message composer is on screen", () => {
  const { composer, input, send } = activePage().elements;
  expect(isRendered(composer), "the composer is not rendered").toBe(true);
  expect(isRendered(input), "the message input is not rendered").toBe(true);
  expect(isRendered(send), "the Send button is not rendered").toBe(true);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The room does not scroll the whole page vertically
step("no vertical page scroll is present", () => {
  // The room's margins and height fit the viewport together, and the body is a flow root so the room's margins do not
  // collapse through it into the document height. The measured scroll height is the Playwright adapter's.
  const env = environment();
  expect(
    declarationsFor("body:has(.family-chat-shell)", env)["display"],
    "the body lets the room's margins collapse",
  ).toBe("flow-root");
  const room = declarationsFor(".family-chat-shell", env);
  const blockMargin = numberOf(
    room["margin-block"] ?? room["margin"]?.split(/\s+/u)[0],
    "the room's block margin",
  );
  const height = numberOf(room["height"], "the room's height");
  expect(
    height + BOTH_SIDES * blockMargin,
    `the room and its margins are taller than the ${env.height} px screen`,
  ).toBeLessThanOrEqual(env.height);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message uses most of a narrow phone's width
step("the message takes at least 80 percent of the viewport width", () => {
  // The message's own share of the room: its `max-width` percentage of the history, which is inset by the room's
  // side padding and the history's margin, all declared at this viewport.
  const env = environment();
  const message =
    declarationsFor(".family-chat-message", env)["max-width"] ?? "";
  // oxlint-disable-next-line unicorn/prefer-number-coercion -- parseFloat reads the number in a CSS length such as "12px"; Number would reject the unit
  const percent = Number.parseFloat(message);
  expect(
    message.endsWith("%") && percent > 0,
    `the message max-width is ${JSON.stringify(message)}`,
  ).toBe(true);
  const shell = numberOf(
    declarationsFor(".family-chat-shell", env)["padding-inline"],
    "the room's side padding",
  );
  const history = numberOf(
    declarationsFor(".family-chat-history", env)["margin-inline"],
    "the history's margin",
  );
  const share =
    ((env.width - BOTH_SIDES * shell - BOTH_SIDES * history) * percent) /
    PERCENT /
    env.width;
  expect(
    share,
    `the message takes ${Math.round(share * PERCENT)}% of the viewport`,
  ).toBeGreaterThanOrEqual(MESSAGE_WIDTH_MIN_SHARE);
});

step(
  "the visitor types a draft of {int} lines into the composer",
  async (count) => {
    const lines = Number(count);
    const { line, padding, border, cap } = composerGeometry();
    if (hasRegion()) {
      // The reader is following a history in this scenario, and no room page is open. The composer's growth is the
      // height its draft needs up to the cap; the history beside it gives up that much room, which is what the follower
      // must answer. The measured growth is the Playwright adapter's.
      const wanted = Math.min(lines * line + padding + border, cap);
      shrinkRegion(Math.max(0, wanted - RESTING_COMPOSER_PX));
      await settle();
      return;
    }
    const page = activePage();
    const { input } = page.elements;
    // The page reads the window's height for a viewport-unit cap, so the window holds this scenario's height.
    page.window.innerHeight = device().viewport.height;
    // Happy-dom lays nothing out, so the content height a browser would measure is supplied for this draft.
    Object.defineProperty(input, "scrollHeight", {
      configurable: true,
      get: () => lines * line + padding,
    });
    input.value = Array.from(
      { length: lines },
      (_unused, index) => `line ${index + 1}`,
    ).join("\n");
    input.dispatchEvent(
      asDouble<Event>(new page.window.Event("input", { bubbles: true })),
    );
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The message composer grows with a long draft and then stops at five lines
step("the message composer is at least two lines tall", () => {
  const { line, padding, border } = composerGeometry();
  expect(composerHeight(), "the composer height").toBeGreaterThanOrEqual(
    RESTING_LINES * line + padding + border,
  );
});

step("the message composer is at most five lines tall", () => {
  const geometry = composerGeometry();
  const fiveLines =
    CAP_LINES * geometry.line + geometry.padding + geometry.border;
  expect(geometry.cap, "the stylesheet's composer cap").toBeLessThanOrEqual(
    fiveLines + HALF_PX,
  );
  expect(composerHeight(), "the composer height").toBeLessThanOrEqual(
    geometry.cap + HALF_PX,
  );
});

// The cap is exactly five lines: a cap of four lines' height would also pass "at most five lines", so this step adds the
// lower bound, and the scroll the page sets once the draft passes the cap.
step(
  "the message composer stops at its five-line cap and scrolls the rest of the draft",
  () => {
    const geometry = composerGeometry();
    const fiveLines =
      CAP_LINES * geometry.line + geometry.padding + geometry.border;
    expect(
      Math.abs(geometry.cap - fiveLines),
      "the stylesheet's composer cap is five lines",
    ).toBeLessThanOrEqual(HALF_PX);
    expect(
      composerHeight(),
      "the composer grows to its cap",
    ).toBeGreaterThanOrEqual(fiveLines - HALF_PX);
    expect(
      activePage().elements.input.style.overflowY,
      "the draft scrolls past the cap",
    ).toBe("auto");
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The message composer leaves most of a short screen to the conversation
step("the message composer is at most 22 percent of the screen height", () => {
  // A short window keeps most of its height for the conversation: the box's cap is the smaller of its five-line cap and
  // 22 percent of the window, and the box never grows past that cap.
  const share = COMPOSER_HEIGHT_MAX_SHARE * environment().height;
  expect(
    composerGeometry().cap,
    "the composer's cap is not a share of the window",
  ).toBeLessThanOrEqual(share + HALF_PX);
  expect(composerHeight(), "the composer height").toBeLessThanOrEqual(
    share + HALF_PX,
  );
});

step("the Send button is on screen", () => {
  expect(
    isRendered(activePage().elements.send),
    "the Send button is not rendered",
  ).toBe(true);
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The repository write toggle text meets the contrast target
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Send button text meets the contrast target
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Inline text in my own message stays readable
step("the Send button text has a contrast ratio of at least 4.5 to 1", () => {
  const declared = declarationsFor(".family-chat-send", environment());
  const background = resolveVars(declared["background"] ?? "");
  const text = resolveVars(declared["color"] ?? "");
  const ratio = contrastRatio(background, text);
  expect(ratio, `${text} on ${background}`).toBeGreaterThanOrEqual(
    TEXT_CONTRAST_MIN,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Family Chat message box has an accessible name
step("the Family Chat message box is named {string}", (name) => {
  // The accessible name is the label the template ties to the box. The label is visually hidden, not removed.
  const template = readFileSync(FAMILY_TEMPLATE, "utf8");
  const label =
    /<label for="family-chat-message-input">(?<label>[^<]*)<\/label>/u.exec(
      template,
    );
  expect(label?.[1]?.trim()).toBe(name);
});
