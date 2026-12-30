import { expect } from "vitest";
import { declarationsFor } from "../support/shipped_css";
import { laidOut, step } from "./codex_layout.part1.steps";
import {
  PREVIEWS_SELECTOR,
  PREVIEW_SELECTOR,
  composerModel,
} from "./codex_layout.part8.steps";
import { largestDeclared, shownRefusals } from "./codex_layout.part9.steps";
import {
  conversationParts,
  declaredComposerPacking,
} from "./codex_layout.part10.steps";

/** Decimal places a laid-out length is compared to. */
const LENGTH_DIGITS = 3;
/** A percentage of a whole. */
const PERCENT = 100;

step("the pending photos sit in one row of about {int} pixels", (width) => {
  const env = laidOut();
  expect(
    composerModel().photos,
    "the scenario attached no photo",
  ).toBeGreaterThan(0);
  expect(
    largestDeclared(PREVIEW_SELECTOR, ["width"], env),
    "the photo thumbnail width",
  ).toBeCloseTo(Number(width), LENGTH_DIGITS);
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
    ).toBeGreaterThanOrEqual((env.height * Number(percent)) / PERCENT);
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
