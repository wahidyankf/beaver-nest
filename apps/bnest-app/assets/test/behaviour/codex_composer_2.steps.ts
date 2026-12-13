import { asDouble } from "../support/boundary";
import { readFileSync } from "node:fs";
import { declarationsFor, lengthPx, resolveVars } from "../support/shipped_css";
import {
  CHAT_TEMPLATE,
  TOUCH_TARGET_PX,
  check,
  click,
  currentPage,
  step,
} from "./codex_composer_support";
import {
  checkClearOnlyOnYes,
  focusedRole,
  laidOut,
  ownMessage,
} from "./codex_composer_support_2";

step("the visitor presses Escape", () => {
  const built = currentPage();
  const target = built.document.activeElement ?? built.document.body;
  target.dispatchEvent(
    asDouble<Event>(
      new built.window.KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
});

// A Tab that leaves the confirmation moves focus to a control outside it. The browser sends a focusout that names
// that control, as the chat_controls.js rule reads it; this model moves focus to the message box, which is outside
// the confirmation. The real Tab order is walked in Chromium (bnest-app-fe-e2e, Clear chat steps).
step("the visitor tabs out of the confirmation", () => {
  const built = currentPage();
  const from = built.document.activeElement ?? built.document.body;
  const outside = built.textarea;
  outside.focus();
  const leaving = new built.window.FocusEvent("focusout", { bubbles: true });
  // The focus target is set on the event itself, as the browser sends it; the event class's init type does not take it.
  Object.defineProperty(leaving, "relatedTarget", { value: outside });
  from.dispatchEvent(asDouble<Event>(leaving));
});

step("the visitor chooses Yes, delete", () => {
  click("[data-role='clear-chat-yes']");
});

step("the confirmation asks {string}", (text) => {
  check(
    currentPage().document.querySelector(
      "[data-role='clear-chat-confirm'] .clear-chat-question",
    )?.textContent === text,
    "the confirmation asks a different question",
  );
});

step("the confirmation offers {string} and {string}", (yes, cancel) => {
  const buttons = [
    ...currentPage().document.querySelectorAll(
      "[data-role='clear-chat-confirm'] button",
    ),
  ].map((button) => button.textContent?.trim());
  check(
    buttons.join("|") === `${cancel}|${yes}`,
    `the confirmation offers ${buttons.join(", ")}`,
  );
});

step("the conversation still shows {string}", (text) => {
  const shown = currentPage().document.querySelector(
    "[data-role='user-message']",
  )?.textContent;
  check(shown === text, `the conversation shows ${JSON.stringify(shown)}`);
});

step("nothing is cleared yet", () => {
  check(
    currentPage().clears === 0,
    "the clear request was sent before the confirmation",
  );
  checkClearOnlyOnYes();
});

step("the confirmation is closed", () => {
  const confirmation = currentPage().document.querySelector<HTMLElement>(
    "[data-role='clear-chat-confirm']",
  );
  check(confirmation?.hidden === true, "the confirmation is still open");
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The confirmation takes focus and cancel returns focus to Clear chat
step("keyboard focus is on the confirmation's Cancel button", () => {
  check(focusedRole() === "clear-chat-cancel", `focus is on ${focusedRole()}`);
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Escape with focus outside the confirmation closes it and leaves focus where it is
step("the visitor moves focus to the message box", () => {
  currentPage().textarea.focus();
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Escape returns focus from message content to the message
step("keyboard focus is on the message box", () => {
  const built = currentPage();
  check(
    built.document.activeElement === built.textarea,
    `focus is on ${built.document.activeElement?.tagName ?? "nothing"}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Confirming clears the conversation
step("keyboard focus is on the Clear chat button", () => {
  check(focusedRole() === "clear-chat", `focus is on ${focusedRole()}`);
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor clears the chat and starts a new conversation
step("the conversation shows no messages", () => {
  // This layer proves the clear request: the browser counter proves the click, and the template proves that only "Yes, delete"
  // carries the LiveView clear event. The server empties the conversation; the e2e binding checks that no message is left.
  checkClearOnlyOnYes();
  const source = readFileSync(CHAT_TEMPLATE, "utf8");
  const cancel =
    /<button[^>]*data-role="clear-chat-cancel"[^>]*>/u.exec(source)?.[0] ?? "";
  check(
    cancel !== "" && !cancel.includes("phx-click"),
    "the Cancel button sends a clear event in chat_live.ex",
  );
  check(
    currentPage().clears === 1,
    `the clear request was sent ${currentPage().clears} times`,
  );
});

// The unit layer proves only that the confirmation is an overlay. Its place on the screen, and that it covers the
// composer without a page scroll, are measured in Chromium (bnest-app-fe-e2e, Clear chat steps).
step("the confirmation is on screen without scrolling the page", () => {
  const env = laidOut();
  check(
    declarationsFor(".clear-chat-confirm", env)["position"] === "absolute",
    "the confirmation is not an overlay",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Clear chat confirmation fits a narrow screen with 44 pixel targets
step("each confirmation button is at least 44 pixels tall and across", () => {
  const env = laidOut();
  const height = lengthPx(
    resolveVars(
      declarationsFor(".clear-chat-actions button", env)["min-height"] ?? "",
    ),
    env,
  );
  const width = lengthPx(
    resolveVars(
      declarationsFor(".clear-chat-actions button", env)["min-width"] ?? "",
    ),
    env,
  );
  check(
    height >= TOUCH_TARGET_PX && width >= TOUCH_TARGET_PX,
    `the buttons are ${width} by ${height} px`,
  );
});

step("the confirmation is no wider than the screen", () => {
  const env = laidOut();
  const width = lengthPx(
    resolveVars(declarationsFor(".clear-chat-confirm", env)["width"] ?? ""),
    env,
  );
  check(
    width <= env.width,
    `the confirmation is ${width} px on a ${env.width} px screen`,
  );
});

// The declared rules anchor the confirmation to its Clear chat button, which sits inside the Codex card. The box is measured
// in Chromium (bnest-app-fe-e2e, Clear chat steps).
step("the confirmation stays inside the Codex card", () => {
  const env = laidOut();
  check(
    declarationsFor(".clear-chat", env)["position"] === "relative",
    "the Clear chat button is not the anchor of the confirmation",
  );
  const confirm = declarationsFor(".clear-chat-confirm", env);
  check(
    confirm["position"] === "absolute" && confirm["inset-inline-end"] === "0",
    "the confirmation is not anchored to the Clear chat button's end edge",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor's message renders Markdown and can show its raw text
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Show raw control reads on the dark visitor bubble
step("a visitor's message with Markdown is in the Codex conversation", () => {
  ownMessage("plain");
});

step(
  "a visitor's message with script and javascript link text is in the Codex conversation",
  () => {
    ownMessage("hostile");
  },
);
