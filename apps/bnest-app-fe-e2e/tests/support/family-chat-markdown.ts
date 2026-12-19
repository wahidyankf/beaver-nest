import { crc32, deflateSync } from "node:zlib";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { messageById } from "./family-chat-gestures";

// Support for family_chat.feature's "Formatted messages" rule: the remote images a
// scenario's message names, and which message a Then step is about.
//
// A remote image never leaves the machine: the browser context answers every request
// to the example origin with a real PNG generated here (no real internet is used).

export const REMOTE_IMAGE_ORIGIN = "https://images.example.test";

// The bodies the rule's Givens send. The unit adapter (`family_chat_markdown.steps.ts`)
// records the same strings, so a change here is a change there.
export const TWO_LINES = "First line\nSecond line";
export const WIDE_MESSAGE =
  "![Wide banner](https://images.example.test/banner.png)\n\n" +
  "| Day | Dinner | Chores | Notes | Shopping | Reminders |\n" +
  "| --- | --- | --- | --- | --- | --- |\n" +
  "| Monday | Soup and bread | Laundry | Call grandma | Milk, eggs, rice | Dentist at ten |";

// A PNG file starts with this fixed eight-byte signature.
const PNG_SIGNATURE = Buffer.from("\u0089PNG\r\n\u001A\n", "latin1");
// Each chunk's length and its CRC-32 checksum are four-byte big-endian integers.
const CHUNK_INTEGER_BYTES = 4;
// The IHDR chunk holds width (4 bytes), height (4), bit depth, colour type, compression, filter and interlace (1 each).
const IHDR_BYTES = 13;
const IHDR_HEIGHT_OFFSET = 4;
// Colour type 2 (RGB) stores three bytes per pixel: red, green, blue.
const RGB_BYTES_PER_PIXEL = 3;
const BLUE_OFFSET = 2;
// Every pixel is the same sage green.
const PIXEL_RED = 128;
const PIXEL_GREEN = 197;
const PIXEL_BLUE = 184;

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(CHUNK_INTEGER_BYTES);
  length.writeUInt32BE(data.length);
  const typed = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const checksum = Buffer.alloc(CHUNK_INTEGER_BYTES);
  checksum.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, checksum]);
}

/**
 * A solid-colour 8-bit RGB PNG of the given size: a real file a browser decodes.
 *
 * @param {number} width - The image width in pixels.
 * @param {number} height - The image height in pixels.
 * @returns {Buffer} The encoded PNG file.
 */
export function makePng(width: number, height: number): Buffer {
  const header = Buffer.alloc(IHDR_BYTES);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, IHDR_HEIGHT_OFFSET);
  // Byte 8 is the bit depth (8); byte 9 is the colour type (2, RGB).
  header[8] = 8;
  header[9] = 2;
  const rowBytes = 1 + width * RGB_BYTES_PER_PIXEL;
  const pixels = Buffer.alloc(rowBytes * height);
  for (let row = 0; row < height; row += 1) {
    const start = row * rowBytes;
    for (let column = 0; column < width; column += 1) {
      const at = start + 1 + column * RGB_BYTES_PER_PIXEL;
      pixels[at] = PIXEL_RED;
      pixels[at + 1] = PIXEL_GREEN;
      pixels[at + BLUE_OFFSET] = PIXEL_BLUE;
    }
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(pixels)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// The banner is wider than any phone viewport; the square image fits inside a message.
const WIDE_PNG_WIDTH = 1200;
const WIDE_PNG_HEIGHT = 60;
const SQUARE_PNG_SIDE = 64;
const WIDE_PNG = makePng(WIDE_PNG_WIDTH, WIDE_PNG_HEIGHT);
const SQUARE_PNG = makePng(SQUARE_PNG_SIDE, SQUARE_PNG_SIDE);

/**
 * Answers every request to the remote image origin with a real PNG, for every page in the
 * context. The wide banner is wider than a phone, so the layout rule has something to hold.
 *
 * @param {BrowserContext} context - The browser context whose pages load the remote images.
 */
export async function serveRemoteImages(
  context: BrowserContext,
): Promise<void> {
  await context.route(`${REMOTE_IMAGE_ORIGIN}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({
      body: path.includes("banner") ? WIDE_PNG : SQUARE_PNG,
      contentType: "image/png",
      status: 200,
    });
  });
}

// Which message a Then step is about. A scenario that sent another member's message or replied
// names it here; an own send leaves no entry, so the newest rendered row is the message. Keyed by
// the page, which is per scenario, so one scenario never reads another's message.
const targetIds = new WeakMap<Page, string>();

export function setTargetMessage(page: Page, messageId: string): void {
  targetIds.set(page, messageId);
}

export function targetIdOf(page: Page): string | undefined {
  return targetIds.get(page);
}

export function targetMessage(page: Page): Locator {
  const messageId = targetIds.get(page);
  return messageId !== undefined && messageId !== ""
    ? messageById(page, messageId)
    : page.locator('[data-role="family-chat-message"]').last();
}

/**
 * The message's rendered body element (the server's markdown element, or the text fallback).
 *
 * @param {Page} page - The page showing the family chat room.
 * @returns {Locator} The body element of the message the scenario is about.
 */
export function targetBody(page: Page): Locator {
  return targetMessage(page).locator('[data-role="family-chat-message-body"]');
}

interface DeclaredWeight {
  readonly computed: string;
  readonly declared: string | undefined;
}

// The weight each strong element with this text renders at, next to the weight the stylesheet sets for it. The
// stylesheet weight is the last rule that matches the element and sets one; with no such rule the browser's bold (700)
// applies.
export async function boldWeightsOf(
  strong: Locator,
  text: string,
): Promise<{ computed: string; expected: string }[]> {
  const found = await strong.evaluateAll(
    (elements: readonly Element[], label: string): DeclaredWeight[] => {
      const weighted: CSSStyleRule[] = [];
      for (const sheet of document.styleSheets) {
        try {
          for (const rule of sheet.cssRules) {
            if (rule instanceof CSSStyleRule && rule.style.fontWeight !== "") {
              weighted.push(rule);
            }
          }
        } catch {
          // A stylesheet whose rules the page cannot read sets no weight.
        }
      }
      const weights: DeclaredWeight[] = [];
      for (const element of elements) {
        if (element.textContent.trim() !== label) {
          continue;
        }
        let declared: string | undefined;
        for (const rule of weighted) {
          try {
            if (element.matches(rule.selectorText)) {
              declared = rule.style.fontWeight;
            }
          } catch {
            // A selector the element cannot be tested against is no rule for it.
          }
        }
        weights.push({
          computed: getComputedStyle(element).fontWeight,
          declared,
        });
      }
      return weights;
    },
    text,
  );
  return found.map(({ computed, declared }) => ({
    computed,
    expected: declared === undefined || declared === "bold" ? "700" : declared,
  }));
}
