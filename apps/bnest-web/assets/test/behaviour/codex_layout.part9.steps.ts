import { expect } from "vitest";
import { declarationsFor, lengthPx, resolveVars } from "../support/shipped_css";
import type { Environment } from "../support/shipped_css";
import {
  ATTACH_MENU,
  ATTACH_MENU_ITEM,
  visibleRefusalLimit,
} from "./codex_layout.part8.steps";
import type { ComposerModel } from "./codex_layout.part8.steps";
import { pixels } from "./codex_layout.part1.steps";

/** A box has a top border and a bottom border. */
const BOTH_SIDES = 2;

/**
 * The refusals the composer shows: identical messages once, the first occurrence kept, at most the production limit.
 * @param {ComposerModel} model - The composer's state.
 * @returns {number} The number of refusal rows shown.
 */
export function shownRefusals(model: ComposerModel): number {
  return Math.min(new Set(model.refusals).size, visibleRefusalLimit());
}

/**
 * A declared length in CSS pixels, or undefined when the rule gives none (or gives `auto`).
 * @param {string} selector - The selector to read.
 * @param {string} property - The property to read.
 * @param {Environment} env - The viewport the page is laid out for.
 * @returns {number | undefined} The length, or undefined.
 */
export function declaredLength(
  selector: string,
  property: string,
  env: Environment,
): number | undefined {
  const value = declarationsFor(selector, env)[property];
  if (value === undefined) {
    return undefined;
  }
  const px = lengthPx(resolveVars(value), env);
  return Number.isNaN(px) ? undefined : px;
}

/**
 * The largest declared length of the listed properties; a size no rule declares is an error, never zero.
 * @param {string} selector - The selector to read.
 * @param {readonly string[]} properties - The properties to compare.
 * @param {Environment} env - The viewport the page is laid out for.
 * @returns {number} The largest length in pixels.
 */
export function largestDeclared(
  selector: string,
  properties: readonly string[],
  env: Environment,
): number {
  const found = properties
    .map((property) => declaredLength(selector, property, env))
    .filter((px): px is number => px !== undefined);
  if (found.length === 0) {
    throw new Error(
      `${selector} declares no ${properties.join(" or ")} in this window`,
    );
  }
  return Math.max(...found);
}

/**
 * A gap: its longhand when the rules declare one, else the shorthand (the same convention as the padding below).
 * @param {string} selector - The selector to read.
 * @param {Environment} env - The viewport the page is laid out for.
 * @returns {number} The gap in pixels.
 */
export function gapPx(selector: string, env: Environment): number {
  const longhand = declaredLength(selector, "row-gap", env);
  if (longhand !== undefined) {
    return longhand;
  }
  return largestDeclared(selector, ["gap"], env);
}

// A padding shorthand of three or more values gives its bottom as the third.
const THREE_VALUE_BOX = 3;

/**
 * The padding on one side: the longhands when declared (their larger value), else the block or box shorthand.
 * @param {string} selector - The selector to read.
 * @param {"start" | "end"} side - The side to read.
 * @param {Environment} env - The viewport the page is laid out for.
 * @returns {number} The padding in pixels.
 */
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
  if (found.length > 0) {
    return Math.max(...found);
  }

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
  if (box === undefined) {
    throw new Error(`${selector} declares no ${side} padding`);
  }
  // Top, right, bottom, left: a three-value box gives its bottom as the third value.
  const tokens = box.split(/\s+/u);
  const bottom = tokens.length >= THREE_VALUE_BOX ? tokens[2] : tokens[0];
  const token = side === "start" ? tokens[0] : bottom;
  return pixels(token ?? "", `${selector} box padding`, env);
}

/**
 * The border width on one side, from the side's own border, the border width, or the border shorthand.
 * @param {string} selector - The selector to read.
 * @param {"top" | "bottom"} side - The side to read.
 * @param {Environment} env - The viewport the page is laid out for.
 * @returns {number} The border width in pixels.
 */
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
  if (value === undefined) {
    throw new Error(`${selector} declares no ${side} border`);
  }
  const width = (value.split(/\s+/u)[0] ?? "").trim();
  if (width === "none") {
    return 0;
  }
  return pixels(width, `${selector} ${side} border`, env);
}

function menuItemWidth(env: Environment): number {
  const menu = ATTACH_MENU;
  const { padding } = declarationsFor(menu, env);
  if (padding === undefined) {
    throw new Error(`${menu} declares no padding`);
  }
  // Top, right, bottom, left: the horizontal padding is the second and the fourth value, each defaulting to its pair.
  const parts = padding.split(/\s+/u);
  const right = parts[1] ?? parts[0] ?? "";
  const left = parts[3] ?? parts[1] ?? parts[0] ?? "";
  return (
    largestDeclared(menu, ["min-width"], env) -
    pixels(left, `${menu} left padding`, env) -
    pixels(right, `${menu} right padding`, env) -
    BOTH_SIDES * borderPx(menu, "top", env)
  );
}

/**
 * A control's size: its larger declared width (min-width or width) and height (min-height or height). A menu item
 * declares no width: its grid stretches it to the menu's declared minimum width, less the menu's padding and border.
 * @param {string} selector - The control's selector.
 * @param {number} minimum - The least size in pixels.
 * @param {Environment} env - The viewport the page is laid out for.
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
