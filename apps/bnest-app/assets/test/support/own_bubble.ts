// The text colours of the inline elements a Markdown body renders inside the Family Chat own (dark) bubble, read from
// the shipped stylesheets through `shipped_css.ts`. Both the unit proof and the behaviour binding use these, so a rule
// that colours an element with a light-bubble literal fails in both.

import { asDouble } from "./boundary";
import { luminanceContrast, relativeLuminance } from "./wcag_contrast";
import { declarationsFor, hexOf, resolveVars } from "./shipped_css";
import type { Environment } from "./shipped_css";

const HEX_RADIX = 16;
/** More token-to-token hops than any colour in the stylesheets takes. */
const TOKEN_DEPTH_MAX = 4;
/** A percentage of a whole. */
const PERCENT = 100;

export const OWN_BUBBLE =
  ".family-chat-message--own .family-chat-message-bubble";
// Colours do not depend on the width: the own bubble redefines its tokens at every width.
const OWN_ENV: Environment = { coarse: false, height: 768, width: 1024 };

/**
 * The declarations an element takes inside the own bubble: a rule scoped to the own bubble wins over the element's own
 * rule, as the cascade does, so an override such as a header tint is the value measured.
 * @param {string} elementSelector - The element's selector.
 * @param {string} property - The property to read.
 * @returns {string | undefined} The declared value, or undefined.
 */
function ownDeclaration(
  elementSelector: string,
  property: string,
): string | undefined {
  const scoped = declarationsFor(`${OWN_BUBBLE} ${elementSelector}`, OWN_ENV)[
    property
  ];
  return scoped ?? declarationsFor(elementSelector, OWN_ENV)[property];
}

/**
 * The colour an element's text takes inside the own bubble: its own colour rule, else the body's ink.
 * @param {string} elementSelector - The element's selector.
 * @returns {string} The text colour.
 */
export function ownTextColour(elementSelector: string): string {
  const own = declarationsFor(OWN_BUBBLE, OWN_ENV);
  const declared =
    ownDeclaration(elementSelector, "color") ?? "var(--chat-ink)";
  // A token the own bubble redefines takes the own value; the rest resolve to their shipped value.
  const token = /^var\((?<token>--[\w-]+)\)$/u.exec(declared.trim())?.[1];
  if (token !== undefined && own[token] !== undefined) {
    return hexOf(own[token]);
  }
  return hexOf(declared);
}

/**
 * The own bubble's fill, from its surface token.
 * @returns {string} The fill as #rrggbb.
 */
export function ownBubbleFill(): string {
  return hexOf(
    declarationsFor(OWN_BUBBLE, OWN_ENV)["--markdown-surface"] ?? "",
  );
}

type Rgb = readonly [number, number, number];

function rgbOf(hex: string): Rgb {
  const match =
    /^#(?<red>[0-9a-f]{2})(?<green>[0-9a-f]{2})(?<blue>[0-9a-f]{2})$/iu.exec(
      hex.trim(),
    );
  if (!match) {
    throw new Error(`not a #rrggbb colour: ${JSON.stringify(hex)}`);
  }
  return asDouble<Rgb>(
    [match[1], match[2], match[3]].map((part) =>
      Number.parseInt(part ?? "", HEX_RADIX),
    ),
  );
}

/**
 * A declared colour as a colour and an opacity. Tokens are resolved first, so `var(--chat-code-bg)` is read as the
 * `color-mix()` it names. Only the two forms the stylesheets use are read; any other value throws, so a new form is
 * noticed rather than measured wrongly.
 * @param {string} value - The declared colour.
 * @returns {{ colour: Rgb; alpha: number }} The colour and its opacity.
 */
function layerOf(value: string): { colour: Rgb; alpha: number } {
  // A token can name another token (`--chat-code-bg` names `--bnest-ink`), so resolve until none is left.
  let resolved = value.trim();
  for (let depth = 0; resolved.includes("var("); depth += 1) {
    if (depth > TOKEN_DEPTH_MAX) {
      throw new Error(`a colour's tokens do not resolve: ${value}`);
    }
    resolved = resolveVars(resolved).trim();
  }
  const mix =
    /^color-mix\(in srgb,\s*(?<colour>#[0-9a-f]{6})\s+(?<alpha>\d+(?:\.\d+)?)%,\s*transparent\)$/iu.exec(
      resolved,
    );
  if (mix) {
    return { alpha: Number(mix[2]) / PERCENT, colour: rgbOf(mix[1] ?? "") };
  }
  return { alpha: 1, colour: rgbOf(resolved) };
}

/**
 * The colour of a layer painted over a backdrop, channel by channel (source-over).
 * @param {Readonly<{ colour: Rgb; alpha: number }>} layer - The painted colour and its opacity.
 * @param {Rgb} backdrop - The colour beneath.
 * @returns {Rgb} The blended colour.
 */
function over(
  layer: Readonly<{ colour: Rgb; alpha: number }>,
  backdrop: Rgb,
): Rgb {
  return asDouble<Rgb>(
    layer.colour.map(
      (channel, index) =>
        layer.alpha * channel + (1 - layer.alpha) * (backdrop[index] ?? 0),
    ),
  );
}

function luminanceOf(colour: Rgb): number {
  const [red, green, blue] = colour;
  return relativeLuminance(red, green, blue);
}

function ratioOf(first: Rgb, second: Rgb): number {
  return luminanceContrast(luminanceOf(first), luminanceOf(second));
}

/**
 * The colour an inline element's text sits on: the element's own background (a translucent one is blended onto the
 * own bubble's fill, as a browser paints it), or the fill itself when the element has none.
 * @param {string} elementSelector - The element's selector.
 * @returns {Rgb} The backdrop colour.
 */
export function ownBackdropOf(elementSelector: string): Rgb {
  const fill = rgbOf(ownBubbleFill());
  const painted =
    ownDeclaration(elementSelector, "background-color") ??
    ownDeclaration(elementSelector, "background");
  if (painted === undefined || painted.trim() === "none") {
    return fill;
  }
  return over(layerOf(painted), fill);
}

/**
 * The WCAG contrast of an inline element's text on what it sits on (its own background over the own fill).
 * @param {string} elementSelector - The element's selector.
 * @returns {number} The contrast ratio.
 */
export function ownInlineContrast(elementSelector: string): number {
  return ratioOf(
    rgbOf(ownTextColour(elementSelector)),
    ownBackdropOf(elementSelector),
  );
}
