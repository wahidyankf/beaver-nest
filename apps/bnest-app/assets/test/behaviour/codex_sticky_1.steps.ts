import { readFileSync } from "node:fs";
import { expect } from "vitest";
import { lengthPx } from "../support/shipped_css";
import { recall, remember } from "./support/scenario_memory";
import {
  APP_JS,
  ROOM_SHELLS,
  codexComposerBox,
  envOf,
  expectCodexConversationIsTheOnlyScroller,
  expectCodexPanelFillsScreen,
  expectDeclared,
  expectFamilyHistoryIsTheOnlyScroller,
  expectFamilyShellFillsScreen,
  expectNotTakenOutOfFlow,
  roomUnderTest,
  screenOf,
  shellHeightWhenVisible,
  step,
} from "./codex_sticky_support";

/** The lines the box's cap must hold at least. */
const CAP_LINES_MIN = 2;

// The seeded count lives in Chromium (the e2e binding seeds the conversation). Here the count is recorded, so the When
// below can refuse a scenario that never set a conversation to scroll.
step("a Codex conversation holds {int} messages", (count) => {
  remember("codexMessages", Number(count));
});

// Vitest cannot scroll a conversation: this When checks the declared scroller and the recorded count, the two things a
// scroll needs. The scroll itself is performed in Chromium by the e2e binding of the same step text.
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex message list keeps its overscroll inside itself
step("the visitor scrolls the Codex conversation to the middle", () => {
  expect(
    recall<number>("codexMessages"),
    "the scenario seeded a Codex conversation to scroll",
  ).toBeGreaterThan(0);
  expectCodexConversationIsTheOnlyScroller();
});

step("the visitor scrolls the family conversation to the middle", () => {
  expectFamilyHistoryIsTheOnlyScroller();
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex header and composer stay in place while the messages scroll
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A smaller screen from the soft keyboard keeps the Codex composer on screen
step("the Codex header is at the top of the screen", () => {
  expectCodexPanelFillsScreen();
  expectNotTakenOutOfFlow(".chat-header");
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Family Chat header and composer stay in place while the messages scroll
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Family Chat header and composer stay in place with a fine pointer
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A smaller screen from the soft keyboard keeps the Family Chat header, composer and newest message on screen
step("the Family Chat header is at the top of the screen", () => {
  expectFamilyShellFillsScreen();
  expectNotTakenOutOfFlow(".family-chat-header");
});

step("the Codex composer is at the bottom of the screen", () => {
  expectCodexPanelFillsScreen();
  expectNotTakenOutOfFlow(".composer");
});

step("the Family Chat composer is at the bottom of the screen", () => {
  expectFamilyShellFillsScreen();
  expectNotTakenOutOfFlow(".family-chat-composer");
});

step("the newest Codex message ends above the composer", () => {
  expectCodexConversationIsTheOnlyScroller();
  expectNotTakenOutOfFlow(".composer");
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The last Family Chat message is not hidden behind the composer
step("the newest Family Chat message ends above the composer", () => {
  expectFamilyHistoryIsTheOnlyScroller();
  expectNotTakenOutOfFlow(".family-chat-composer");
});

step("the page does not scroll", () => {
  // Only the room under test: its shell is sized to the visible area, and the page (html and body) clips to it.
  const room = roomUnderTest();
  const shell = room === "codex" ? ".chat-shell" : ".family-chat-shell";
  const root = `html:has(${shell})`;
  const body = `body:has(${shell})`;
  expect(
    expectDeclared(shell)["height"] ?? "",
    `${shell} is sized to the visible area`,
  ).toContain("dvh");
  expect(expectDeclared(root)["overflow"], `${root} clips the page`).toBe(
    "hidden",
  );
  expect(expectDeclared(body)["overflow"], `${body} clips the page`).toBe(
    "hidden",
  );
  // A body with its own minimum height of the viewport unit can scroll by the browser toolbar's height.
  expect(
    expectDeclared(body)["min-height"],
    `${body} does not add the viewport unit's height`,
  ).toBe("0");
});

step("the soft keyboard shrinks the screen to {string}", (spec) => {
  // The page writes the visual viewport's height to --vvh, and the shell's height reads it, so the shell is the height
  // the screen has left. Verified here only by the declared rule and the emulated resize; a real phone's keyboard is
  // checked by hand (ADR 005, Accepted limits).
  const screen = screenOf(spec);
  for (const selector of ROOM_SHELLS) {
    const declared = expectDeclared(selector)["height"] ?? "";
    expect(
      declared.includes("var(--vvh"),
      `${selector} reads --vvh, which follows the visible area`,
    ).toBe(true);
    const shown = shellHeightWhenVisible(selector, screen);
    expect(shown, `${selector} height at ${spec}`).toBeLessThanOrEqual(
      screen.height,
    );
    // The Family shell keeps a 2.5rem margin; the Codex shell takes the whole visible area.
    expect(
      screen.height - shown,
      `${selector} gives up at most its margin`,
    ).toBeLessThanOrEqual(lengthPx("2.5rem", envOf()));
  }
});

// The keyboard path end to end: the Codex shell reads --vvh (with 100dvh as its fallback), and app.js starts the writer at
// the top level of the page script, so a mounted page writes --vvh. The e2e binding checks the written value in Chromium.
step("the Codex room fills the visible area above the keyboard", () => {
  for (const selector of [".chat-shell"]) {
    expect(
      expectDeclared(selector)["height"] ?? "",
      `${selector} reads --vvh, with 100dvh as the fallback`,
    ).toContain("var(--vvh, 100dvh)");
  }
  expect(
    /^installVisualViewportHeight\(\);$/mu.test(readFileSync(APP_JS, "utf8")),
    "app.js starts the --vvh writer at the top level of the page script",
  ).toBe(true);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A smaller screen from the soft keyboard keeps the Family Chat header, composer and newest message on screen
step(
  "the Family Chat room follows the visible area through the --vvh height",
  () => {
    expect(
      expectDeclared(".family-chat-shell")["height"] ?? "",
      "the Family Chat shell reads --vvh, which follows the visible area",
    ).toContain("var(--vvh");
    expect(
      /^installVisualViewportHeight\(\);$/mu.test(readFileSync(APP_JS, "utf8")),
      "app.js starts the --vvh writer at the top level of the page script",
    ).toBe(true);
  },
);

// A box taken out of the column (absolute or fixed) fails here; the real on-screen check is the e2e binding.
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A long Codex draft grows the message box to its cap and keeps Send and the header on screen
step("the Send button and the Codex header are on screen", () => {
  expectNotTakenOutOfFlow(".send-button");
  expectNotTakenOutOfFlow(".chat-header");
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A long Family Chat draft grows the message box to its cap and keeps Send and the header on screen
step("the Family Chat Send button and header are on screen", () => {
  expectNotTakenOutOfFlow(".family-chat-send");
  expectNotTakenOutOfFlow(".family-chat-header");
});

step(
  "the Codex header keeps its full height and its controls stay inside it",
  () => {
    // The controls' boxes are measured in Chromium; here the header's column rule must not let it shrink.
    expectCodexPanelFillsScreen();
    expectNotTakenOutOfFlow(".chat-header");
    expect(
      expectDeclared(".chat-header")["flex-shrink"],
      "the header does not shrink",
    ).toBe("0");
  },
);

// The box's resting height is a phone's 3.25 rem, below two lines, so the two-line claim is the growth: the box fits its
// draft (field-sizing: content) up to a cap that holds two lines and their chrome. Chromium measures the grown box in
// the e2e binding; this layer checks the rule that makes it grow.
step("the Codex message box is at least two lines tall", () => {
  const env = envOf();
  const box = expectDeclared(".composer textarea");
  expect(box["field-sizing"], "the box grows with its draft").toBe("content");
  const { linePx, chromePx } = codexComposerBox();
  const cap = lengthPx(box["max-height"] ?? "", env);
  expect(
    cap,
    "the box's cap holds two lines and their chrome",
  ).toBeGreaterThanOrEqual(CAP_LINES_MIN * linePx + chromePx);
});

step("the Codex message box is no taller than {int} lines", (lines) => {
  const env = envOf();
  const cap = lengthPx(
    expectDeclared(".composer textarea")["max-height"] ?? "",
    env,
  );
  expect(Number.isNaN(cap), "the message box has a height cap").toBe(false);
  // N lines of text plus the box's own padding and border, the same measure the e2e binding uses.
  const { linePx, chromePx } = codexComposerBox();
  const limit = Number(lines) * linePx + chromePx;
  expect(
    cap,
    "the message box cap, in pixels, with its chrome",
  ).toBeLessThanOrEqual(limit + 1);
});

step("the Codex message list keeps its overscroll inside itself", () => {
  expectCodexConversationIsTheOnlyScroller();
  expect(
    expectDeclared(".conversation")["overscroll-behavior"],
    "the Codex message list keeps its overscroll inside itself",
  ).toBe("contain");
});
