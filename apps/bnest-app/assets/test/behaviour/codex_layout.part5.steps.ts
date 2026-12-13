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
  declarationsFor,
  lengthPx,
  resolveVars,
  type Environment,
} from "../support/shipped_css";
import { recallOr, remember } from "./support/scenario_memory";
import { here, pixels } from "./codex_layout.part1.steps";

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

const ATTACH_MENU = '[data-role="attach-menu"]';

const ATTACH_MENU_ITEM = '[data-role="attach-menu"] [role="menuitem"]';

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
  if (!match) throw new Error(`production code declares no ${label}`);
  return Number(match[1]);
}

/** The most refusals the composer shows at once, as AttachmentRefusals declares it. */
export function visibleRefusalLimit(): number {
  return productionNumber(REFUSALS_SOURCE, /@limit (\d+)/u, "refusal limit");
}

/** The most photos one message takes, as the domain declares it. */
function photoLimit(): number {
  return productionNumber(DOMAIN_SOURCE, /@max_count (\d+)/u, "photo limit");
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
interface ComposerModel {
  readonly photos: number;
  readonly refusals: readonly string[];
}

const COMPOSER_MODEL = "codexComposerModel";

export function composerModel(): ComposerModel {
  return recallOr<ComposerModel>(COMPOSER_MODEL, { photos: 0, refusals: [] });
}

export function refuse(...messages: string[]): void {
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

/** The refusals the composer shows: identical messages once, the first occurrence kept, at most the production limit. */
export function shownRefusals(model: ComposerModel): number {
  return Math.min(new Set(model.refusals).size, visibleRefusalLimit());
}

/** A declared length in CSS pixels, or undefined when the rule gives none (or gives `auto`). */
export function declaredLength(
  selector: string,
  property: string,
  env: Environment,
): number | undefined {
  const value = declarationsFor(selector, env)[property];
  if (value === undefined) return undefined;
  const px = lengthPx(resolveVars(value), env);
  return Number.isNaN(px) ? undefined : px;
}

/** The largest declared length of the listed properties; a size no rule declares is an error, never zero. */
export function largestDeclared(
  selector: string,
  properties: readonly string[],
  env: Environment,
): number {
  const found = properties
    .map((property) => declaredLength(selector, property, env))
    .filter((px): px is number => px !== undefined);
  if (found.length === 0)
    throw new Error(
      `${selector} declares no ${properties.join(" or ")} in this window`,
    );
  return Math.max(...found);
}

/** A gap: its longhand when the rules declare one, else the shorthand (the same convention as the padding below). */
export function gapPx(selector: string, env: Environment): number {
  const longhand = declaredLength(selector, "row-gap", env);
  if (longhand !== undefined) return longhand;
  return largestDeclared(selector, ["gap"], env);
}

/** The padding on one side: the longhands when declared (their larger value), else the block or box shorthand. */
export function paddingPx(
  selector: string,
  side: "start" | "end",
  env: Environment,
): number {
  const longhands =
    side === "start"
      ? ["padding-block-start", "padding-top"]
      : ["padding-block-end", "padding-bottom"];
  const found = longhands
    .map((property) => declaredLength(selector, property, env))
    .filter((px): px is number => px !== undefined);
  if (found.length > 0) return Math.max(...found);

  const declared = declarationsFor(selector, env);
  const block = declared["padding-block"];
  if (block !== undefined) {
    const tokens = block.split(/\s+/u);
    return pixels(
      side === "start" ? (tokens[0] ?? "") : (tokens[1] ?? tokens[0] ?? ""),
      `${selector} block padding`,
      env,
    );
  }
  const box = declared["padding"];
  if (box === undefined)
    throw new Error(`${selector} declares no ${side} padding`);
  // top, right, bottom, left: a three-value box gives its bottom as the third value.
  const tokens = box.split(/\s+/u);
  const token =
    side === "start" ? tokens[0] : tokens.length >= 3 ? tokens[2] : tokens[0];
  return pixels(token ?? "", `${selector} box padding`, env);
}

/** The border width on one side, from the side's own border, the border width, or the border shorthand. */
export function borderPx(
  selector: string,
  side: "top" | "bottom",
  env: Environment,
): number {
  const declared = declarationsFor(selector, env);
  const value =
    declared[`border-${side}`] ??
    declared[`border-${side}-width`] ??
    declared["border-width"] ??
    declared["border"];
  if (value === undefined)
    throw new Error(`${selector} declares no ${side} border`);
  const width = (value.split(/\s+/u)[0] ?? "").trim();
  if (width === "none") return 0;
  return pixels(width, `${selector} ${side} border`, env);
}

/**
 * A control's size: its larger declared width (min-width or width) and height (min-height or height). A menu item
 * declares no width: its grid stretches it to the menu's declared minimum width, less the menu's padding and border.
 */
export function sizedAtLeast(
  selector: string,
  minimum: number,
  env: Environment,
): void {
  const width =
    selector === ATTACH_MENU_ITEM
      ? menuItemWidth(env)
      : largestDeclared(selector, ["width", "min-width"], env);
  const height = largestDeclared(selector, ["height", "min-height"], env);
  expect(width, `${selector} is ${width} px wide`).toBeGreaterThanOrEqual(
    minimum,
  );
  expect(height, `${selector} is ${height} px tall`).toBeGreaterThanOrEqual(
    minimum,
  );
}

function menuItemWidth(env: Environment): number {
  const menu = ATTACH_MENU;
  const padding = declarationsFor(menu, env)["padding"];
  if (padding === undefined) throw new Error(`${menu} declares no padding`);
  // top, right, bottom, left: the horizontal padding is the second and the fourth value, each defaulting to its pair.
  const parts = padding.split(/\s+/u);
  const right = parts[1] ?? parts[0] ?? "";
  const left = parts[3] ?? parts[1] ?? parts[0] ?? "";
  return (
    largestDeclared(menu, ["min-width"], env) -
    pixels(left, `${menu} left padding`, env) -
    pixels(right, `${menu} right padding`, env) -
    2 * borderPx(menu, "top", env)
  );
}
