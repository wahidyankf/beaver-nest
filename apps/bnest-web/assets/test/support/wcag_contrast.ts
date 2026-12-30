// WCAG 2 contrast arithmetic, shared by the tests that check shipped colours against the contrast floors.

/** The largest value of one eight-bit colour channel. */
const CHANNEL_MAX = 255;
/** At or below this sRGB value a channel is on the linear segment of the transfer curve. */
const LINEAR_LIMIT = 0.03928;
/** The slope of that linear segment. */
const LINEAR_SLOPE = 12.92;
/** The offset, scale, and exponent of the curve's power segment. */
const GAMMA_OFFSET = 0.055;
const GAMMA_SCALE = 1.055;
const GAMMA = 2.4;
/** How much each linear channel adds to relative luminance (ITU-R BT.709 primaries). */
const RED_WEIGHT = 0.2126;
const GREEN_WEIGHT = 0.7152;
const BLUE_WEIGHT = 0.0722;
/** The flare WCAG adds to both luminances before it divides them. */
const FLARE = 0.05;
/** Where each channel's two hex digits start in `#rrggbb`, and how many there are. */
const RED_AT = 1;
const GREEN_AT = 3;
const BLUE_AT = 5;
const HEX_DIGITS = 2;
const HEX_RADIX = 16;
/** How many decimals a ratio is reported with in a failure message. */
const RATIO_DECIMALS = 2;

/** The least contrast WCAG 2 AA asks of text (success criterion 1.4.3). */
export const TEXT_CONTRAST_MIN = 4.5;
/** The least contrast WCAG 2 AA asks of non-text parts such as focus rings and borders (success criterion 1.4.11). */
export const NON_TEXT_CONTRAST_MIN = 3;

/**
 * A contrast ratio as a failure message reports it.
 * @param {number} ratio - The ratio.
 * @returns {string} The ratio to two decimals.
 */
export function ratioText(ratio: number): string {
  return ratio.toFixed(RATIO_DECIMALS);
}

/**
 * One eight-bit sRGB channel, linearised.
 * @param {number} channel - The channel, from 0 to 255.
 * @returns {number} The linear value, from 0 to 1.
 */
function linear(channel: number): number {
  const value = channel / CHANNEL_MAX;
  return value <= LINEAR_LIMIT
    ? value / LINEAR_SLOPE
    : ((value + GAMMA_OFFSET) / GAMMA_SCALE) ** GAMMA;
}

/**
 * WCAG relative luminance of an eight-bit sRGB colour.
 * @param {number} red - The red channel, from 0 to 255.
 * @param {number} green - The green channel, from 0 to 255.
 * @param {number} blue - The blue channel, from 0 to 255.
 * @returns {number} The relative luminance, from 0 to 1.
 */
export function relativeLuminance(
  red: number,
  green: number,
  blue: number,
): number {
  return (
    RED_WEIGHT * linear(red) +
    GREEN_WEIGHT * linear(green) +
    BLUE_WEIGHT * linear(blue)
  );
}

/**
 * The WCAG contrast ratio of two relative luminances, in either order.
 * @param {number} first - One relative luminance.
 * @param {number} second - The other relative luminance.
 * @returns {number} The ratio, from 1 to 21.
 */
export function luminanceContrast(first: number, second: number): number {
  return (Math.max(first, second) + FLARE) / (Math.min(first, second) + FLARE);
}

/**
 * The three eight-bit channels of a `#rrggbb` colour.
 * @param {string} hex - The colour, as `#rrggbb`.
 * @returns {[number, number, number]} Its red, green, and blue channels.
 */
export function hexChannels(hex: string): [number, number, number] {
  const channelAt = (offset: number): number =>
    Number.parseInt(hex.slice(offset, offset + HEX_DIGITS), HEX_RADIX);
  return [channelAt(RED_AT), channelAt(GREEN_AT), channelAt(BLUE_AT)];
}

/**
 * WCAG relative luminance of a `#rrggbb` colour.
 * @param {string} hex - The colour, as `#rrggbb`.
 * @returns {number} The relative luminance, from 0 to 1.
 */
export function hexLuminance(hex: string): number {
  return relativeLuminance(...hexChannels(hex));
}

/**
 * The WCAG contrast ratio of two `#rrggbb` colours.
 * @param {string} first - One colour, as `#rrggbb`.
 * @param {string} second - The other colour, as `#rrggbb`.
 * @returns {number} The ratio, from 1 to 21.
 */
export function hexContrast(first: string, second: string): number {
  return luminanceContrast(hexLuminance(first), hexLuminance(second));
}
