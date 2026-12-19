// Step bindings for the touch and short-screen layout scenarios of specs/apps/bnest/app-fe/behaviours/chat.feature
// (tag `@fe-vitest-unit`): control sizes on a touch pointer, the composer text size, the scroll cues and height caps
// of replies, and the focus rings.
//
// happy-dom has no layout engine, so each Then checks the declared values the shipped stylesheet gives the page for
// the scenario's viewport and pointer (`support/shipped_css.ts`). The rendered boxes are measured in Chromium by
// `bnest-app-fe-e2e`, which owns the same step texts. A reply's markup is the canned fixture the server and
// Playwright use, so the elements a Then names are the ones a reader would see.
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import {
  contrastRatio,
  declarationsFor,
  cornerRadii,
  resolveVars,
} from "../support/shipped_css";
import { recallOr, remember } from "./support/scenario_memory";
import { here, laidOut, step } from "./codex_layout.part1.steps";
import { TEXT_CONTRAST_MIN } from "../support/wcag_contrast";

step(
  "the Codex Send button has the same background as the Family Chat Send button",
  () => {
    const env = laidOut();
    const codex = resolveVars(
      declarationsFor(".send-button", env)["background"] ?? "",
    );
    const family = resolveVars(
      declarationsFor(".family-chat-send", env)["background"] ?? "",
    );
    expect(codex, "the Codex Send button background").not.toBe("");
    expect(codex).toBe(family);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex Send button has four equal round corners that match the Family Chat Send button
step("the Codex Send button has four equal corner radii", () => {
  const radius = resolveVars(
    declarationsFor(".send-button", laidOut())["border-radius"] ?? "",
  );
  expect(radius, "the Codex Send button border-radius").not.toBe("");
  const [topLeft, topRight, bottomRight, bottomLeft] = cornerRadii(radius);
  expect([topRight, bottomRight, bottomLeft]).toEqual([
    topLeft,
    topLeft,
    topLeft,
  ]);
});

step(
  "the Codex Send button has the same corner radius as the Family Chat Send button",
  () => {
    const env = laidOut();
    const codex = resolveVars(
      declarationsFor(".send-button", env)["border-radius"] ?? "",
    );
    const family = resolveVars(
      declarationsFor(".family-chat-send", env)["border-radius"] ?? "",
    );
    expect(codex, "the Codex Send button border-radius").not.toBe("");
    expect(codex).toBe(family);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex Send button and the Family Chat Send button share one colour
step("the Codex Send button text meets the contrast target", () => {
  const declared = declarationsFor(".send-button", laidOut());
  const ratio = contrastRatio(
    resolveVars(declared["background"] ?? ""),
    resolveVars(declared["color"] ?? ""),
  );
  expect(ratio).toBeGreaterThanOrEqual(TEXT_CONTRAST_MIN);
});

// --- Attachments on a short window (chat.feature, Rule "Codex image attachments") ---------------------------------
//
// Each threshold is worked out from the step's own number and from the sizes the shipped rules declare for the window.
// The scenario's photos and refusals are modelled from its steps, and the limits they must respect are read from the
// production modules that decide them (AttachmentRefusals and Attachment). The model counts each stacked line of the
// composer once, takes the larger of two declarations that both apply, and bounds the header by its declared height,
// so it is a conservative estimate. A claim that depends on a wrapped line is measured in Chromium
// (bnest-app-fe-e2e). A declaration a claim needs that the stylesheet does not give fails; it is never read as zero.
export const ATTACH_ROW = '[data-role="attach-row"]';

export const ATTACH_TOGGLE = '[data-role="attach-toggle"]';

export const ATTACH_MENU = '[data-role="attach-menu"]';

export const ATTACH_MENU_ITEM = '[data-role="attach-menu"] [role="menuitem"]';

export const PREVIEW_SELECTOR = '[data-role="attachment-preview"]';

export const PREVIEWS_SELECTOR = '[data-role="attachment-previews"]';

const REMOVE_SELECTOR = '[data-role="attachment-remove"]';

export const DISMISS_SELECTOR = '[data-role="attachment-dismiss"]';

export const ERRORS_SELECTOR = '[data-role="attachment-errors"]';

export const IN_ROW_DISMISS_SELECTOR = ".inline-notice-dismiss";

export const COMPOSER_TEXTAREA = ".composer textarea";

export const SEND_BUTTON = ".send-button";

export const COMPOSER_CONTROLS = [
  ATTACH_TOGGLE,
  ATTACH_MENU_ITEM,
  REMOVE_SELECTOR,
  DISMISS_SELECTOR,
];

const LIB_DIR = path.resolve(here, "../../../lib");

const REFUSALS_SOURCE = path.join(
  LIB_DIR,
  "bnest_app_web/components/attachment_refusals.ex",
);

const DOMAIN_SOURCE = path.join(
  LIB_DIR,
  "bnest_app/codex_chat/domain/attachment.ex",
);

const UNSUPPORTED_REFUSAL =
  "Only PNG, JPEG, GIF or WebP photos can be attached.";

function productionNumber(
  file: string,
  pattern: RegExp,
  label: string,
): number {
  const match = pattern.exec(readFileSync(file, "utf8"));
  if (!match) {
    throw new Error(`production code declares no ${label}`);
  }
  return Number(match[1]);
}

/**
 * The most refusals the composer shows at once, as AttachmentRefusals declares it.
 * @returns {number} The limit.
 */
export function visibleRefusalLimit(): number {
  return productionNumber(
    REFUSALS_SOURCE,
    /@limit (?<limit>\d+)/u,
    "refusal limit",
  );
}

/**
 * The most photos one message takes, as the domain declares it.
 * @returns {number} The limit.
 */
function photoLimit(): number {
  return productionNumber(
    DOMAIN_SOURCE,
    /@max_count (?<limit>\d+)/u,
    "photo limit",
  );
}

export function unsupportedRefusal(): string {
  expect(
    readFileSync(DOMAIN_SOURCE, "utf8").includes(UNSUPPORTED_REFUSAL),
    "the domain module words this refusal differently",
  ).toBe(true);
  return UNSUPPORTED_REFUSAL;
}

function tooManyRefusal(): string {
  expect(
    readFileSync(DOMAIN_SOURCE, "utf8").includes(
      "You can attach up to #{@max_count} photos.",
    ),
    "the domain module words the photo limit refusal differently",
  ).toBe(true);
  return `You can attach up to ${photoLimit()} photos.`;
}

/** The photos and the refusal messages the scenario's attach steps produced, in order. */
export interface ComposerModel {
  readonly photos: number;
  readonly refusals: readonly string[];
}

const COMPOSER_MODEL = "codexComposerModel";

export function composerModel(): ComposerModel {
  return recallOr<ComposerModel>(COMPOSER_MODEL, { photos: 0, refusals: [] });
}

export function refuse(...messages: readonly string[]): void {
  const model = composerModel();
  remember(COMPOSER_MODEL, {
    photos: model.photos,
    refusals: [...model.refusals, ...messages],
  });
}

/** A photo joins the composer, or is refused once the message already holds the photo limit. */
export function attachPhoto(): void {
  const model = composerModel();
  if (model.photos >= photoLimit()) {
    refuse(tooManyRefusal());
    return;
  }
  remember(COMPOSER_MODEL, {
    photos: model.photos + 1,
    refusals: model.refusals,
  });
}
