import { expect } from "vitest";
import { declarationsFor, lengthPx, resolveVars } from "../support/shipped_css";
import type { Environment } from "../support/shipped_css";
import { laidOut, step } from "./codex_layout.part1.steps";
import {
  codexTemplateIndex,
  conversationTakesTheRoomLeft,
  growsIn,
  headerConversationComposerInOrder,
  headerKeepsControlsOnRows,
} from "./codex_layout.part5.steps";
import { conversationParts } from "./codex_layout.part10.steps";

/** A percentage of a whole. */
const PERCENT = 100;
/** The widest window that lays the Codex out as a phone. */
const PHONE_WIDTH_MAX_PX = 767;
/** The tallest a one-row Codex header may be. */
const HEADER_HEIGHT_MAX_PX = 110;

// The {int} values below are read here, from the shipped CSS and the window: the conversation's room is the panel less
// the header and the composer, and the header and the composer take the pixels their declared rules give. Chromium
// measures the rendered boxes in codex-phone-layout.steps.ts, which holds the same floors.
function shareOfWindow(pixelCount: number, env: Environment): number {
  return (pixelCount / env.height) * PERCENT;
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
  if (env.width <= PHONE_WIDTH_MAX_PX) {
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
    ).toBeLessThanOrEqual(HEADER_HEIGHT_MAX_PX);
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
