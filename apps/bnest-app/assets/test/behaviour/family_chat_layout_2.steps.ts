import { expect } from "vitest";
import {
  contrastRatio,
  declarationsFor,
  cornerRadii,
  resolveVars,
} from "../support/shipped_css";
import { remember } from "./support/scenario_memory";
import { environment, step } from "./family_chat_layout_support";
import { TEXT_CONTRAST_MIN } from "../support/wcag_contrast";

step(
  "the message box placeholder has at least 4.5 to 1 contrast with the box",
  () => {
    const env = environment();
    const ink = resolveVars(
      declarationsFor(".family-chat-message-input::placeholder", env)[
        "color"
      ] ?? "",
    );
    const background = resolveVars(
      declarationsFor(".family-chat-message-input", env)["background"] ?? "",
    );
    expect(
      contrastRatio(background, ink),
      `${ink} on ${background}`,
    ).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Family Chat Send button has four equal round corners
step("the Family Chat Send button has four equal corner radii", () => {
  const radius = resolveVars(
    declarationsFor(".family-chat-send", environment())["border-radius"] ?? "",
  );
  expect(radius, "the Family Chat Send border-radius").not.toBe("");
  const [topLeft, topRight, bottomRight, bottomLeft] = cornerRadii(radius);
  expect([topRight, bottomRight, bottomLeft]).toEqual([
    topLeft,
    topLeft,
    topLeft,
  ]);
});

// --- Then: a long unbroken draft keeps the room, the composer and Send inside the screen -----------------------

step(
  "the visitor types an unbroken {int} character address into the composer",
  (length) => {
    // The Playwright adapter types the address and measures the boxes. The CSS checked below is a regression guard;
    // nothing here shows that it is the cause of the outcome.
    remember("familyUnbrokenDraft", Number(length));
  },
);

step("the Family room is inside the screen", () => {
  // Regression guard: a column sized to its content would let a long line widen the room.
  expect(
    declarationsFor(".family-chat-shell", environment())[
      "grid-template-columns"
    ],
    "the room's column is sized to its content",
  ).toBe("minmax(0, 1fr)");
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A long unbroken draft keeps the Codex chat inside the screen
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A long unbroken draft leaves the Family room inside the screen (a regression guard)
step("the Send button is on screen and is not covered by the composer", () => {
  // Regression guard: a first column sized to its content, or a box with an automatic minimum width, would let a long
  // line widen the composer.
  const env = environment();
  expect(
    declarationsFor(".family-chat-composer", env)["grid-template-columns"],
    "the composer's first column is sized to its content",
  ).toMatch(/^minmax\(0, 1fr\)/u);
  expect(
    declarationsFor(".family-chat-message-input", env)["min-width"],
    "the message box keeps an automatic minimum width",
  ).toBe("0");
});
