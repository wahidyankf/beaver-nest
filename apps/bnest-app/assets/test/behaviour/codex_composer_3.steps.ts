import { asDom, must } from "../support/boundary";
import { readFileSync } from "node:fs";
import { declarationsFor, lengthPx, resolveVars } from "../support/shipped_css";
import { recall } from "./support/scenario_memory";
import {
  assertNoDarkPreferenceRule,
  assertNoThemeControl,
  assertPageBackgroundIsLight,
  assertSingleLightAppearance,
} from "./support/appearance";
import {
  CHAT_TEMPLATE,
  TOUCH_TARGET_PX,
  check,
  click,
  currentPage,
  step,
} from "./codex_composer_support";
import {
  laidOut,
  ownMessage,
  ownMessageFixture,
} from "./codex_composer_support_2";

step(
  "a visitor's message with line breaks and indentation is in the Codex conversation",
  () => {
    ownMessage("whitespace");
  },
);

step("the visitor's message shows its Markdown rendered", () => {
  const viewName = currentPage().document.querySelector<HTMLElement>(
    "[data-role='own-message']",
  )?.dataset["view"];
  check(viewName === "rendered", `the message shows its ${viewName} view`);
});

step(
  "the visitor's message has a {string} control of at least 44 pixels",
  (label) => {
    const toggle = currentPage().document.querySelector(
      "[data-role='raw-toggle']",
    );
    check(
      toggle?.textContent.includes(label) === true,
      `the control does not read ${label}`,
    );
    const env = laidOut();
    const height = lengthPx(
      resolveVars(declarationsFor(".own-raw-toggle", env)["min-height"] ?? ""),
      env,
    );
    check(height >= TOUCH_TARGET_PX, `the control is ${height} px tall`);
  },
);

function ownMessageView(): string | undefined {
  return currentPage().document.querySelector<HTMLElement>(
    "[data-role='own-message']",
  )?.dataset["view"];
}

// The label names the view the visitor asks for. The toggle is clicked only when that view is not already showing, so
// The own-message view each action shows.
const OWN_MESSAGE_VIEWS = new Map<string, "raw" | "rendered">([
  ["Show raw", "raw"],
  ["Show rendered", "rendered"],
]);

// "Show raw" and "Show rendered" are different actions.
step("the visitor chooses {string} on the visitor's message", (label) => {
  const wanted = OWN_MESSAGE_VIEWS.get(label) ?? null;
  check(
    wanted !== null,
    `no own-message view is named ${JSON.stringify(label)}`,
  );
  if (ownMessageView() !== wanted) {
    click("[data-role='raw-toggle']");
  }
  check(
    ownMessageView() === wanted,
    `the view is ${ownMessageView()} after choosing ${label}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The raw view of a hostile visitor's message shows text, not HTML
step("the visitor's message shows the exact typed text", () => {
  const built = currentPage();
  const message = built.document.querySelector("[data-role='own-message']");
  const raw =
    built.document.querySelector<HTMLElement>("[data-role='user-message-raw']")
      ?.textContent ?? "";
  check(
    asDom<HTMLElement | null>(message)?.dataset["view"] === "raw",
    "the raw view is not showing",
  );
  check(
    raw === recall<string>("typedText"),
    `the raw view shows ${JSON.stringify(raw)}`,
  );
});

step("the control reads {string}", (label) => {
  // The label is the span the shipped stylesheet leaves displayed for the message's current view, not a recomputed name.
  const env = laidOut();
  const viewName = currentPage().document.querySelector<HTMLElement>(
    "[data-role='own-message']",
  )?.dataset["view"];
  const shownSpan = ["show", "hide"].find((name) => {
    const inView = declarationsFor(
      `.own-message[data-view="${viewName}"] .own-raw-${name}`,
      env,
    )["display"];
    const base = declarationsFor(`.own-raw-${name}`, env)["display"];
    return (inView ?? base) !== "none";
  });
  const shown = shownSpan === "show" ? "Show raw" : "Show rendered";
  check(shown === label, `the control reads ${shown} in the ${viewName} view`);
});

step("the visitor's message contains no script element", () => {
  const raw = currentPage().document.querySelector(
    "[data-role='user-message-raw']",
  );
  check(
    raw?.querySelector("script") === null,
    "the raw view holds a script element",
  );
  const rendered = currentPage().document.querySelector(
    "[data-role='user-message']",
  );
  check(
    rendered?.querySelector("script") === null,
    "the rendered view holds a script element",
  );
});

step("the visitor's message contains no javascript link", () => {
  const rendered = currentPage().document.querySelector(
    "[data-role='user-message']",
  );
  // The mailto link must render, so a message with no anchor cannot pass the javascript check.
  check(
    rendered?.querySelectorAll(
      "a[href='mailto:test-user-visitor@example.invalid']",
    ).length === 1,
    "the mailto link is not rendered once",
  );
  check(
    rendered?.querySelector("a[href^='javascript:']") === null,
    "a javascript link is rendered",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The raw view keeps the typed line breaks and spaces
step("the visitor's message keeps the typed line breaks and spaces", () => {
  const raw = currentPage().document.querySelector(
    "[data-role='user-message-raw']",
  )?.textContent;
  const typed = ownMessageFixture("whitespace").input;
  check(raw === typed, `the raw view is ${JSON.stringify(raw)}`);
  const env = laidOut();
  check(
    declarationsFor(".own-raw", env)["white-space"] === "pre-wrap",
    "the raw view does not keep whitespace",
  );
});

// --- Light appearance ------------------------------------------------------------------------

// The dark preference has no effect because no rule answers it (ADR 005, decision 3).
step("the visitor's system prefers a dark color scheme", () => {
  assertNoDarkPreferenceRule();
});

step("the page has no color theme control", () => {
  assertNoThemeControl();
});

step("the page background is light", () => {
  assertSingleLightAppearance();
  assertPageBackgroundIsLight();
});

// The rows a wrapping header takes are measured by the Playwright adapter. Here the declared rules must make the header a
// flex row, which may wrap once onto a second line on a phone.
step("the Codex header has at most two rows", () => {
  const env = laidOut();
  check(
    declarationsFor(".chat-header", env)["display"] === "flex",
    "the header is not a flex row",
  );
});

step(
  "the header's tab order follows the screen: brand, Options, access state, model badge",
  () => {
    // Keyboard focus follows source order, so the source must match the phone layout. A CSS `order` would move a
    // control on screen without moving it in the source, so no header child may carry one.
    const env = laidOut();
    for (const selector of [
      ".brand-identity",
      ".chat-controls",
      ".chat-access",
      ".model-badge",
      ".chat-options-toggle",
    ]) {
      check(
        (declarationsFor(selector, env)["order"] ?? "0") === "0",
        `${selector} has a CSS order, which moves it on screen`,
      );
    }
    const source = readFileSync(CHAT_TEMPLATE, "utf8");
    const at = [
      "brand-identity",
      "chat-options-toggle",
      "repository-access",
      "model-badge",
    ].map((role) => source.indexOf(role));
    check(
      at.every(
        (index, i) =>
          index >= 0 && (i === 0 || index > must(at[i - 1], "at[i - 1]")),
      ),
      `the header source order is ${at.join(", ")}`,
    );
  },
);
