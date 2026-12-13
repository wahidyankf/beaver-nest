import { expect } from "vitest";
import {
  declarationsFor,
  lengthPx,
  resolveVars,
  type Environment,
} from "../support/shipped_css";
import {
  ATTACH_MENU,
  ATTACH_MENU_ITEM,
  type ComposerModel,
  visibleRefusalLimit,
} from "./codex_layout.part8.steps";
import { pixels } from "./codex_layout.part1.steps";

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
