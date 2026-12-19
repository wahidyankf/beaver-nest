import { hexLuminance, luminanceContrast } from "./wcag_contrast";
import type { Environment } from "./shipped_css_rules";
import { ROOT_PX, allRules } from "./shipped_css_rules";

/** A percentage of a whole: one viewport unit is a hundredth of the viewport. */
const PERCENT = 100;

function compare(actual: number, operator: string, expected: number): boolean {
  if (operator === "<=") {
    return actual <= expected;
  }
  if (operator === ">=") {
    return actual >= expected;
  }
  if (operator === "<") {
    return actual < expected;
  }
  if (operator === ">") {
    return actual > expected;
  }
  return actual === expected;
}

function px(value: string): number {
  const match = /^(?<amount>-?\d*\.?\d+)(?<unit>px|rem|em)?$/u.exec(
    value.trim(),
  );
  if (!match) {
    return Number.NaN;
  }
  const amount = Number(match[1]);
  return match[2] === "rem" || match[2] === "em" ? amount * ROOT_PX : amount;
}

function featureMatches(feature: string, env: Environment): boolean {
  const range =
    /^(?<axis>width|height)\s*(?<comparison><=|>=|<|>|=)\s*(?<bound>.+)$/u.exec(
      feature,
    );
  if (range) {
    const actual = range[1] === "width" ? env.width : env.height;
    return compare(actual, range[2] ?? "=", px(range[3] ?? ""));
  }
  const pair = /^(?<feature>[a-z-]+)\s*:\s*(?<value>.+)$/u.exec(feature);
  if (!pair) {
    return false;
  }
  const [, name = "", value = ""] = pair;
  if (name === "max-width") {
    return env.width <= px(value);
  }
  if (name === "min-width") {
    return env.width >= px(value);
  }
  if (name === "max-height") {
    return env.height <= px(value);
  }
  if (name === "min-height") {
    return env.height >= px(value);
  }
  if (name === "pointer") {
    return value === "coarse" ? env.coarse : value === "fine" && !env.coarse;
  }
  // A touch pointer cannot hover; a fine pointer can.
  if (name === "hover") {
    return value === "hover" ? !env.coarse : value === "none" && env.coarse;
  }
  if (name === "prefers-reduced-motion") {
    return value === "no-preference";
  }
  return false;
}

/**
 * Whether a media query list holds for the environment: commas are alternatives, `and` joins features.
 * @param {string} query - The media query list.
 * @param {Environment} env - The viewport and pointer.
 * @returns {boolean} Whether it matches.
 */
export function mediaMatches(query: string, env: Environment): boolean {
  return query.split(",").some((alternative) =>
    alternative.split(/\s+and\s+/u).every((term) => {
      const trimmed = term.trim();
      if (!trimmed.startsWith("(")) {
        return trimmed === "screen" || trimmed === "all";
      }
      return featureMatches(trimmed.replaceAll(/^\(|\)$/gu, "").trim(), env);
    }),
  );
}

/**
 * Every sizing rule of an image the shipped stylesheet declares for this environment: the selector that names an
 * `img`, and the `max-width` or `width` it sets there. A later rule's value is listed as well as an earlier one's.
 * Values are returned as written: a `var()` is not resolved, because a diagram's width is set by its script at run
 * time, which no stylesheet declares.
 * @param {Environment} env - The viewport and pointer.
 * @returns {{ selector: string; property: string; value: string }[]} The image sizing rules.
 */
export function imageSizingRules(
  env: Environment,
): { selector: string; property: string; value: string }[] {
  const found: { selector: string; property: string; value: string }[] = [];
  for (const rule of allRules()) {
    if (rule.media !== null && !mediaMatches(rule.media, env)) {
      continue;
    }
    for (const selector of rule.selectors) {
      if (!/\bimg\b/u.test(selector)) {
        continue;
      }
      for (const property of ["max-width", "width"]) {
        const value = rule.declarations[property];
        if (value !== undefined) {
          found.push({ property, selector, value });
        }
      }
    }
  }
  return found;
}

/**
 * The value a custom property holds on `:root`, or undefined when no `:root` rule declares it.
 * @param {string} name - The custom property name.
 * @returns {string | undefined} Its value, or undefined.
 */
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

/**
 * Replaces every `var(--token)` in a value with the token's own value, and every `var(--token, fallback)` with the
 * fallback when no `:root` rule declares the token (what a browser does). The page writes `--vvh` at run time, so the
 * shipped stylesheet declares none, and the `100dvh` fallback is the value these checks read.
 * @param {string} value - The declared value.
 * @returns {string} The value with its tokens resolved.
 */
export function resolveVars(value: string): string {
  return value.replaceAll(
    /var\((?<name>--[\w-]+)(?:,\s*(?<fallback>[^()]+?))?\)/gu,
    (_match, name: string, fallback: string | undefined) => {
      if (fallback !== undefined && rootValue(name) === undefined) {
        return fallback;
      }
      // The token's own value on `:root`, with its own `var()` references resolved.
      const tokenValue = rootValue(name);
      if (tokenValue === undefined) {
        throw new Error(`the shipped stylesheet declares no ${name}`);
      }
      return resolveVars(tokenValue);
    },
  );
}

/**
 * The declarations a browser applies to `selector` in this environment; a later rule overrides an earlier one.
 * An `overflow` shorthand also sets `overflow-x` and `overflow-y`, so a later shorthand overrides a longhand that an
 * earlier rule set on one axis, as the browser does.
 * @param {string} selector - The selector to read.
 * @param {Environment} env - The viewport and pointer.
 * @returns {Record<string, string>} The declarations, by property.
 */
export function declarationsFor(
  selector: string,
  env: Environment,
): Record<string, string> {
  const declared: Record<string, string> = {};
  for (const rule of allRules()) {
    if (!rule.selectors.includes(selector)) {
      continue;
    }
    if (rule.media !== null && !mediaMatches(rule.media, env)) {
      continue;
    }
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
 * A `calc()` body of one sum or difference, in pixels; `NaN` when it is not of that form.
 * @param {string} expression - The body inside `calc()`.
 * @param {Environment} env - The viewport the lengths are read in.
 * @param {(value: string, env: Environment) => number} measure - Reads each operand, which may be any length form.
 * @returns {number} The sum or difference in pixels.
 */
function calcPx(
  expression: string,
  env: Environment,
  measure: (value: string, env: Environment) => number,
): number {
  const operands = /^(?<left>.*\S)\s+(?<operator>[+-])\s+(?<right>\S.*)$/u.exec(
    expression,
  );
  if (!operands) {
    return Number.NaN;
  }
  const left = measure(operands[1] ?? "", env);
  const right = measure(operands[3] ?? "", env);
  return operands[2] === "+" ? left + right : left - right;
}

/**
 * A length in CSS pixels for this environment: px, rem, em, vh, svh, dvh, min() or max() of those, and calc() with one
 * `+` or `-` between two such lengths (the only calc forms the shipped rules use). A clamp() is its preferred value kept
 * between the minimum and the maximum.
 * @param {string} value - The length.
 * @param {Environment} env - The viewport the length is read in.
 * @returns {number} The length in pixels.
 */
export function lengthPx(value: string, env: Environment): number {
  const trimmed = value.trim();
  // A safe-area inset is the value a device without that inset reports: 0. The rendered page is measured in e2e.
  if (trimmed.startsWith("env(")) {
    return 0;
  }
  const fn = /^(?<fn>min|max)\((?<args>.*)\)$/u.exec(trimmed);
  if (fn) {
    const parts = (fn[2] ?? "").split(",").map((part) => lengthPx(part, env));
    return fn[1] === "min" ? Math.min(...parts) : Math.max(...parts);
  }
  // Clamp(minimum, preferred, maximum), with each argument a length of the forms above.
  const clamped = /^clamp\((?<args>.*)\)$/u.exec(trimmed);
  if (clamped) {
    const [low = "", preferred = "", high = ""] = (clamped[1] ?? "").split(",");
    return Math.min(
      Math.max(lengthPx(low, env), lengthPx(preferred, env)),
      lengthPx(high, env),
    );
  }
  const calc = /^calc\((?<expression>.*)\)$/u.exec(trimmed);
  if (calc) {
    return calcPx(calc[1] ?? "", env, lengthPx);
  }
  const match =
    /^(?<amount>-?\d*\.?\d+)(?<unit>px|rem|em|vw|vh|svh|dvh)?$/u.exec(trimmed);
  if (!match) {
    return Number.NaN;
  }
  const amount = Number(match[1]);
  if (match[2] === "vw") {
    return (amount / PERCENT) * env.width;
  }
  if (match[2] === "vh" || match[2] === "svh" || match[2] === "dvh") {
    return (amount / PERCENT) * env.height;
  }
  return px(trimmed);
}

/**
 * A colour from `#rrggbb` (the only form these tokens use), as its relative luminance.
 * @param {string} hex - The colour.
 * @returns {number} The relative luminance.
 */
function luminance(hex: string): number {
  const match =
    /^#(?<red>[\da-f]{2})(?<green>[\da-f]{2})(?<blue>[\da-f]{2})$/iu.exec(
      hex.trim(),
    );
  if (!match) {
    throw new Error(`not a #rrggbb colour: ${hex}`);
  }
  return hexLuminance(match[0]);
}

/**
 * The WCAG contrast ratio of two `#rrggbb` colours.
 * @param {string} first - One colour.
 * @param {string} second - The other colour.
 * @returns {number} The contrast ratio.
 */
export function contrastRatio(first: string, second: string): number {
  return luminanceContrast(luminance(first), luminance(second));
}

/** A declared colour value, after its tokens are resolved, as `#rrggbb`. */
/**
 * The four corner radii of a resolved `border-radius` value, in top-left, top-right, bottom-right, bottom-left order.
 * It follows the box shorthand rules: one value for all corners, two for the diagonal pairs, three for top-left,
 * top-right and bottom-right (bottom-left copies top-right), and four for each corner in turn.
 * @param {string} shorthand - The border-radius value.
 * @returns {[string, string, string, string]} The four radii.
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
