import { asDouble } from "./boundary";
import type { Environment } from "./shipped_css_rules";
import { ROOT_PX, allRules } from "./shipped_css_rules";

/**
 * Every sizing rule of an image the shipped stylesheet declares for this environment: the selector that names an
 * `img`, and the `max-width` or `width` it sets there. A later rule's value is listed as well as an earlier one's.
 * Values are returned as written: a `var()` is not resolved, because a diagram's width is set by its script at run
 * time, which no stylesheet declares.
 */
export function imageSizingRules(
  env: Environment,
): { selector: string; property: string; value: string }[] {
  const found: { selector: string; property: string; value: string }[] = [];
  for (const rule of allRules()) {
    if (rule.media !== null && !mediaMatches(rule.media, env)) continue;
    for (const selector of rule.selectors) {
      if (!/\bimg\b/u.test(selector)) continue;
      for (const property of ["max-width", "width"]) {
        const value = rule.declarations[property];
        if (value !== undefined)
          found.push({ selector, property, value: value });
      }
    }
  }
  return found;
}

/** The value a custom property holds on `:root`, or undefined when no `:root` rule declares it. */
function rootValue(name: string): string | undefined {
  let value: string | undefined;
  for (const rule of allRules()) {
    if (
      rule.media === null &&
      rule.selectors.includes(":root") &&
      rule.declarations[name] !== undefined
    ) {
      value = rule.declarations[name];
    }
  }
  return value;
}

/** The value a `--bnest-*` (or any) custom property holds on `:root`, with its own `var()` references resolved. */
function tokenValue(name: string): string {
  const value = rootValue(name);
  if (value === undefined)
    throw new Error(`the shipped stylesheet declares no ${name}`);
  return resolveVars(value);
}

/**
 * Replaces every `var(--token)` in a value with the token's own value, and every `var(--token, fallback)` with the
 * fallback when no `:root` rule declares the token (what a browser does). The page writes `--vvh` at run time, so the
 * shipped stylesheet declares none, and the `100dvh` fallback is the value these checks read.
 */
export function resolveVars(value: string): string {
  return value.replaceAll(
    /var\((--[\w-]+)(?:,\s*([^()]+?))?\)/gu,
    (_match, name: string, fallback: string | undefined) => {
      if (fallback !== undefined && rootValue(name) === undefined)
        return fallback;
      return tokenValue(name);
    },
  );
}

function px(value: string): number {
  const match = /^(-?\d*\.?\d+)(px|rem|em)?$/u.exec(value.trim());
  if (!match) return Number.NaN;
  const amount = Number(match[1]);
  return match[2] === "rem" || match[2] === "em" ? amount * ROOT_PX : amount;
}

function compare(actual: number, operator: string, expected: number): boolean {
  if (operator === "<=") return actual <= expected;
  if (operator === ">=") return actual >= expected;
  if (operator === "<") return actual < expected;
  if (operator === ">") return actual > expected;
  return actual === expected;
}

function featureMatches(feature: string, env: Environment): boolean {
  const range = /^(width|height)\s*(<=|>=|<|>|=)\s*(.+)$/u.exec(feature);
  if (range) {
    const actual = range[1] === "width" ? env.width : env.height;
    return compare(actual, range[2] ?? "=", px(range[3] ?? ""));
  }
  const pair = /^([a-z-]+)\s*:\s*(.+)$/u.exec(feature);
  if (!pair) return false;
  const [, name = "", value = ""] = pair;
  if (name === "max-width") return env.width <= px(value);
  if (name === "min-width") return env.width >= px(value);
  if (name === "max-height") return env.height <= px(value);
  if (name === "min-height") return env.height >= px(value);
  if (name === "pointer")
    return value === "coarse" ? env.coarse : value === "fine" && !env.coarse;
  // A touch pointer cannot hover; a fine pointer can.
  if (name === "hover")
    return value === "hover" ? !env.coarse : value === "none" && env.coarse;
  if (name === "prefers-reduced-motion") return value === "no-preference";
  return false;
}

/** Whether a media query list holds for the environment: commas are alternatives, `and` joins features. */
export function mediaMatches(query: string, env: Environment): boolean {
  return query.split(",").some((alternative) =>
    alternative.split(/\s+and\s+/u).every((term) => {
      const trimmed = term.trim();
      if (!trimmed.startsWith("("))
        return trimmed === "screen" || trimmed === "all";
      return featureMatches(trimmed.replaceAll(/^\(|\)$/gu, "").trim(), env);
    }),
  );
}

/**
 * The declarations a browser applies to `selector` in this environment; a later rule overrides an earlier one.
 * An `overflow` shorthand also sets `overflow-x` and `overflow-y`, so a later shorthand overrides a longhand that an
 * earlier rule set on one axis, as the browser does.
 */
export function declarationsFor(
  selector: string,
  env: Environment,
): Record<string, string> {
  const declared: Record<string, string> = {};
  for (const rule of allRules()) {
    if (!rule.selectors.includes(selector)) continue;
    if (rule.media !== null && !mediaMatches(rule.media, env)) continue;
    for (const [property, value] of Object.entries(rule.declarations)) {
      if (property !== "overflow") {
        declared[property] = value;
        continue;
      }
      const [x = "visible", y = x] = value.split(/\s+/u);
      declared["overflow"] = value;
      declared["overflow-x"] = x;
      declared["overflow-y"] = y;
    }
  }
  return declared;
}

/**
 * A length in CSS pixels for this environment: px, rem, em, vh, svh, dvh, min() or max() of those, and calc() with one
 * `+` or `-` between two such lengths (the only calc forms the shipped rules use). A clamp() is its preferred value kept
 * between the minimum and the maximum.
 */
export function lengthPx(value: string, env: Environment): number {
  const trimmed = value.trim();
  // A safe-area inset is the value a device without that inset reports: 0. The rendered page is measured in e2e.
  if (trimmed.startsWith("env(")) return 0;
  const fn = /^(min|max)\((.*)\)$/u.exec(trimmed);
  if (fn) {
    const parts = (fn[2] ?? "").split(",").map((part) => lengthPx(part, env));
    return fn[1] === "min" ? Math.min(...parts) : Math.max(...parts);
  }
  // clamp(minimum, preferred, maximum), with each argument a length of the forms above.
  const clamped = /^clamp\((.*)\)$/u.exec(trimmed);
  if (clamped) {
    const [low = "", preferred = "", high = ""] = (clamped[1] ?? "").split(",");
    return Math.min(
      Math.max(lengthPx(low, env), lengthPx(preferred, env)),
      lengthPx(high, env),
    );
  }
  const calc = /^calc\((.*)\)$/u.exec(trimmed);
  if (calc) {
    const operands = /^(.*\S)\s+([+-])\s+(\S.*)$/u.exec(calc[1] ?? "");
    if (!operands) return Number.NaN;
    const left = lengthPx(operands[1] ?? "", env);
    const right = lengthPx(operands[3] ?? "", env);
    return operands[2] === "+" ? left + right : left - right;
  }
  const match = /^(-?\d*\.?\d+)(px|rem|em|vw|vh|svh|dvh)?$/u.exec(trimmed);
  if (!match) return Number.NaN;
  const amount = Number(match[1]);
  if (match[2] === "vw") return (amount / 100) * env.width;
  if (match[2] === "vh" || match[2] === "svh" || match[2] === "dvh")
    return (amount / 100) * env.height;
  return px(trimmed);
}

/** A colour from `#rrggbb` (the only form these tokens use), as its relative luminance. */
function luminance(hex: string): number {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/iu.exec(hex.trim());
  if (!match) throw new Error(`not a #rrggbb colour: ${hex}`);
  const [red, green, blue] = [match[1], match[2], match[3]].map((part) => {
    const channel = Number.parseInt(part ?? "0", 16) / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (red ?? 0) + 0.7152 * (green ?? 0) + 0.0722 * (blue ?? 0);
}

/** The WCAG contrast ratio of two `#rrggbb` colours. */
export function contrastRatio(first: string, second: string): number {
  const [light, dark] = asDouble<[number, number]>(
    [luminance(first), luminance(second)].toSorted((a, b) => b - a),
  );
  return (light + 0.05) / (dark + 0.05);
}

/** A declared colour value, after its tokens are resolved, as `#rrggbb`. */
/**
 * The four corner radii of a resolved `border-radius` value, in top-left, top-right, bottom-right, bottom-left order.
 * It follows the box shorthand rules: one value for all corners, two for the diagonal pairs, three for top-left,
 * top-right and bottom-right (bottom-left copies top-right), and four for each corner in turn.
 */
export function cornerRadii(
  shorthand: string,
): [string, string, string, string] {
  const [top = "", right = top, bottom = top, left = right] = shorthand
    .trim()
    .split(/\s+/u);
  return [top, right, bottom, left];
}

export function hexOf(value: string): string {
  return resolveVars(value).trim();
}
