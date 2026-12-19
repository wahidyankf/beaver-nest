import { readFileSync } from "node:fs";
import { expect } from "vitest";
import { device } from "./support/browser_room";
import { recallOr, remember } from "./support/scenario_memory";
import { declarationsFor, lengthPx } from "../support/shipped_css";
import {
  assertNoDarkPreferenceRule,
  assertNoThemeControl,
  assertPageBackgroundIsLight,
  assertSingleLightAppearance,
  templateFor,
} from "./support/appearance";
import {
  actionsControl,
  check,
  familyLaidOutEnv,
  familyRowsInOrder,
  familyShellRows,
  step,
} from "./family_chat_phone_support";

/** The shell's four rows, of which the history is the third (index 2); every other row is outside it. */
const SHELL_ROWS = 4;
const HISTORY_ROW_INDEX = 2;
const OUTSIDE_HISTORY_ROWS = Array.from(
  { length: SHELL_ROWS },
  (_unused, index) => index,
).filter((index) => index !== HISTORY_ROW_INDEX);
/** The least touch target, in CSS pixels (WCAG 2.5.5). */
const TOUCH_TARGET_MIN_PX = 44;

// --- Pointer, viewport and the layout the page is laid out for --------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Text typed straight after Send stays in the Codex message box
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Reopening the options panel shows no stale Clear chat question
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex conversation has most of the screen with an empty draft
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A typical Codex phone view shows the newest message above the composer
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex composer text is 16 pixels on a touch screen
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex options panel keeps 12 pixels from the screen edge on a phone
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex options panel closes on Escape and on a tap outside it
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The last Codex message is not hidden behind the composer
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Family Chat history has most of the screen with an empty draft
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The newest message is fully above the composer on a phone
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The header and the composer leave most of a phone screen to the history
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Family Chat send shortcut hint follows the pointer
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Enter and Shift+Enter follow the pointer in Family Chat
step("the visitor's pointer is a touch pointer", () => {
  remember("familyCoarse", true);
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex message box follows a pointer change while the page is open
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A fine-pointer Enter send keeps keyboard focus in the Family composer
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Enter that confirms a composition does not send in Family Chat
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A held Enter sends one message in Family Chat
step("the visitor's pointer is a fine pointer", () => {
  remember("familyCoarse", false);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Family Chat message box placeholder meets the contrast target
step("the page is laid out", () => {
  // The layout the Thens read: the viewport the scenario set and the pointer it chose.
  remember("familyLaidOut", {
    coarse: recallOr("familyCoarse", false),
    viewport: device().viewport,
  });
});

// --- The composer hint -----------------------------------------------------------------------

// --- Single light appearance ------------------------------------------------------------------

step("an approved admin opens {string}", (pathname) => {
  check(
    readFileSync(templateFor(pathname), "utf8").length > 0,
    `no template serves ${pathname}`,
  );
  remember("openedPath", pathname);
});

// The dark preference has no effect because no rule answers it (ADR 005, decision 3).
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The home page and Codex chat keep one light appearance and have no theme control
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Family Chat keeps one light appearance and has no theme control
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

// The {int} percentage is not read here: the unit layer proves the row rule (the history takes the rest of the shell).
// The measured share at each viewport is checked in Chromium (bnest-app-fe-e2e, Family composer and layout steps).
step(
  "the history takes at least {int} percent of the screen with an empty draft",
  () => {
    const env = familyLaidOutEnv();
    const rows = familyShellRows(env);
    expect(rows[2], "the history is not the row that takes the rest").toBe(
      "1fr",
    );
    const history = declarationsFor(".family-chat-history", env);
    expect(history["grid-row"], "the history is not on row 3").toBe("3");
    expect(
      history["min-height"],
      "the history can be taller than its row",
    ).toBe("0");
    expect(
      history["overflow-y"],
      "the history does not scroll its messages",
    ).toBe("auto");
    familyRowsInOrder();
  },
);

step(
  "the header and the composer take at most {int} pixels outside the history",
  () => {
    const env = familyLaidOutEnv();
    const rows = familyShellRows(env);
    for (const index of OUTSIDE_HISTORY_ROWS) {
      expect(
        rows[index],
        `row ${index + 1} takes the room the history needs`,
      ).toBe("auto");
    }
    expect(
      declarationsFor(".family-chat-composer", env)["grid-row"],
      "the composer is not on row 4",
    ).toBe("4");
    familyRowsInOrder();
  },
);

// The unit layer proves the composer is in its own row after the history and not taken out of the flow. That the
// newest message sits fully above it on screen is measured in Chromium.
step("the newest message is fully above the composer", () => {
  const env = familyLaidOutEnv();
  familyRowsInOrder();
  expect(
    declarationsFor(".family-chat-composer", env)["grid-row"],
    "the composer is not on the row after the history",
  ).toBe("4");
  expect(
    declarationsFor(".family-chat-composer", env)["position"] ?? "",
    "the composer is taken out of the flow, so it can cover the newest message",
  ).not.toBe("absolute");
});

// The control is shown on a fine and on a coarse pointer: no coarse-pointer rule hides it (ADR 005, decision 5). Both
// pointers are checked, so a rule that hides it only on touch fails here.
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The actions control is visible, large enough to press, beside its bubble and inside the history
step("the actions control of that message is visible without a hover", () => {
  for (const coarse of [false, true]) {
    const pointer = coarse ? "a touch" : "a fine";
    const declared = declarationsFor(".family-chat-message-more", {
      ...familyLaidOutEnv(),
      coarse,
    });
    check(
      (declared["opacity"] ?? "1") !== "0",
      `the actions control is declared at opacity ${declared["opacity"]} on ${pointer} pointer`,
    );
    check(
      declared["display"] !== "none",
      `the actions control is declared hidden on ${pointer} pointer`,
    );
  }
});

step(
  "the actions control of that message is at least 44 by 44 CSS pixels",
  () => {
    const env = familyLaidOutEnv();
    const declared = declarationsFor(".family-chat-message-more", env);
    check(
      lengthPx(declared["min-width"] ?? "0", env) >= TOUCH_TARGET_MIN_PX,
      `the actions control's min-width is ${declared["min-width"]}`,
    );
    check(
      lengthPx(declared["min-height"] ?? "0", env) >= TOUCH_TARGET_MIN_PX,
      `the actions control's min-height is ${declared["min-height"]}`,
    );
  },
);

step("the actions control of that message does not overlap its bubble", () => {
  // The control is a grid item in the row under its bubble, so no declared absolute or fixed position can lay it over
  // the bubble. The rendered boxes are measured in Chromium.
  const declared = declarationsFor(
    ".family-chat-message-more",
    familyLaidOutEnv(),
  );
  check(
    !["absolute", "fixed"].includes(declared["position"] ?? ""),
    `the actions control is declared at position ${declared["position"]}`,
  );
});

step("the actions control of that message is inside the history", () => {
  check(
    actionsControl().closest(".family-chat-history") !== null,
    "the actions control is outside the history",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The actions control has an accessible name
step("the actions control of that message has an accessible name", () => {
  const label = actionsControl().getAttribute("aria-label") ?? "";
  check(
    /^Actions for .+'s message$/u.test(label),
    `the actions control is named ${JSON.stringify(label)}`,
  );
});
