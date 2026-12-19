import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

// Shared by the Codex chat step files for the message box, Clear chat, own messages and the phone layout (ADR 005).

export const TEXTAREA = "#chat-composer-form textarea";
export const CONVERSATION = "#chat-conversation";
export const COMPOSER_FORM = "#chat-composer-form";
export const HEADER = ".chat-header";
export const USER_MESSAGE = "[data-role=user-message]";
export const RAW_TEXT = "[data-role=user-message-raw]";
export const CLEAR = "[data-role=clear-chat]";
export const CONFIRM = "[data-role=clear-chat-confirm]";
export const CANCEL = "[data-role=clear-chat-cancel]";
export const YES = "[data-role=clear-chat-yes]";
export const OPTIONS_TOGGLE = "[data-role=chat-options-toggle]";
export const HINT = ".composer-hint, .family-chat-composer-hint";
export const MARKDOWN_MESSAGE = "Keep **these** stars and `code`";
// The link starts a new paragraph, so it is parsed as a link. The mailto link is the positive control.
export const HOSTILE_MESSAGE =
  'Hi <script>alert("x")</script>\n\n[click](javascript:alert("x")) and [ok](mailto:test-user-visitor@example.invalid)';
export const LINES_MESSAGE = "First line\n    indented line\nLast line";
export const TOUCH_TARGET_PX = 44;
// How long a "nothing is sent" Then waits, so a send that would happen has time to reach the page.
export const SETTLE_MS = 500;

const JSON_INDENT = 2;

// The budget measures are also written as JSON when BNEST_SCREENSHOT_DIR is set, for the ADR 005 measured table.
// Nothing is written otherwise.
function recordBudgetMeasure(
  room: "codex" | "family",
  measure: Readonly<{ width: number; height: number }>,
): void {
  const directory = process.env["BNEST_SCREENSHOT_DIR"];
  if (directory === undefined || directory === "") {
    return;
  }
  mkdirSync(directory, { recursive: true });
  const name = `budget-${test.info().project.name}-${room}-${measure.width}x${measure.height}`;
  writeFileSync(
    path.join(directory, `${name}.json`),
    JSON.stringify(measure, null, JSON_INDENT),
  );
}

export function viewportOf(page: Page): { width: number; height: number } {
  const viewport = page.viewportSize();
  if (viewport === null) {
    throw new Error("the viewport is not set");
  }
  return viewport;
}

/**
 * The box of a locator, failing when the element is not rendered.
 *
 * @param {Locator} locator - The element to measure.
 * @param {string} label - How a failure names the element.
 * @returns {Promise<{ x: number; y: number; width: number; height: number }>} The element's bounding box.
 */
export async function boxOf(
  locator: Locator,
  label: string,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error(`${label} has no box`);
  }
  return box;
}

/**
 * Boxes of the Codex room, read in the browser, and the space that is not conversation. One line per run is logged.
 *
 * @param {Page} page - The page showing the Codex room.
 * @returns {Promise<CodexRoomMeasure>} The heights of the room's parts and the space that is not conversation.
 */
export async function measureCodexRoom(page: Page): Promise<CodexRoomMeasure> {
  const viewport = viewportOf(page);
  const header = await boxOf(page.locator(HEADER), "the Codex header");
  const conversation = await boxOf(
    page.locator(CONVERSATION),
    "the conversation",
  );
  const composer = await boxOf(page.locator(COMPOSER_FORM), "the composer");
  const measure: CodexRoomMeasure = {
    composer: composer.height,
    conversation: conversation.height,
    conversationShare: conversation.height / viewport.height,
    gapConversationToComposer:
      composer.y - (conversation.y + conversation.height),
    gapHeaderToConversation: conversation.y - (header.y + header.height),
    header: header.height,
    height: viewport.height,
    room: "codex",
    space: viewport.height - conversation.height,
    width: viewport.width,
  };
  // The measurement log is read from the e2e run output; it is not an assertion.
  process.stdout.write(`PHONE-MEASURE ${JSON.stringify(measure)}\n`);
  return measure;
}

export async function measureCodexBudget(
  page: Page,
): Promise<CodexRoomMeasure> {
  const measure = await measureCodexRoom(page);
  recordBudgetMeasure("codex", measure);
  return measure;
}

/**
 * Boxes of the Family Chat room, read in the browser, and the space that is not history. One line per run is logged.
 *
 * @param {Page} page - The page showing the Family Chat room.
 * @returns {Promise<FamilyRoomMeasure>} The heights of the room's parts and the space that is not history.
 */
export async function measureFamilyRoom(
  page: Page,
): Promise<FamilyRoomMeasure> {
  const viewport = viewportOf(page);
  const header = await boxOf(
    page.locator(".family-chat-header"),
    "the Family header",
  );
  const history = await boxOf(
    page.locator('[data-role="family-chat-history"]'),
    "the Family history",
  );
  const composer = await boxOf(
    page.locator(".family-chat-composer"),
    "the Family composer",
  );
  const measure: FamilyRoomMeasure = {
    composer: composer.height,
    conversation: history.height,
    conversationShare: history.height / viewport.height,
    gapConversationToComposer: composer.y - (history.y + history.height),
    gapHeaderToConversation: history.y - (header.y + header.height),
    header: header.height,
    height: viewport.height,
    room: "family",
    space: viewport.height - history.height,
    width: viewport.width,
  };
  process.stdout.write(`PHONE-MEASURE ${JSON.stringify(measure)}\n`);
  return measure;
}

export async function measureFamilyBudget(
  page: Page,
): Promise<FamilyRoomMeasure> {
  const measure = await measureFamilyRoom(page);
  recordBudgetMeasure("family", measure);
  return measure;
}

export async function settle(page: Page): Promise<void> {
  await page.evaluate(
    async (ms) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }),
    SETTLE_MS,
  );
}

export async function visitorMessageCount(page: Page): Promise<number> {
  return page.locator(USER_MESSAGE).count();
}

/**
 * On a phone the model, effort and Clear chat sit in the options panel, so the panel is opened first. A panel that is
 * already open is left open: the toggle is pressed only while it reports collapsed.
 *
 * @param {Page} page - The page showing the Codex room.
 */
export async function openOptionsIfCollapsed(page: Page): Promise<void> {
  const toggle = page.locator(OPTIONS_TOGGLE);
  if (
    (await toggle.count()) > 0 &&
    (await toggle.isVisible()) &&
    (await toggle.getAttribute("aria-expanded")) === "false"
  ) {
    await toggle.click();
  }
}

/**
 * Clears the Codex chat the way a visitor does: the Options panel is opened on a phone, Clear chat asks for
 * confirmation, and "Yes, delete" clears the chat. Every step that clears the chat uses this one path.
 *
 * @param {Page} page - The page showing the Codex room.
 */
export async function clearCodexChat(page: Page): Promise<void> {
  await openOptionsIfCollapsed(page);
  await page.locator(CLEAR).click();
  await expect(page.locator(CONFIRM)).toBeVisible();
  await page.locator(YES).click();
  // The clear is one server event: its reply removes the old messages, and the photos they held are pruned in that
  // same event. Once no message is shown, a request for one of those photos sees the pruned state.
  await expect(page.locator(USER_MESSAGE)).toHaveCount(0);
}

/**
 * A fine pointer (a mouse), so the hover hint is shown. Only the media override is sent. Switching touch emulation off
 * would leave the page with no primary pointer at all (probed in Chromium: `(pointer: fine)` and `(pointer: coarse)`
 * both false), so the touch emulation is never turned off here.
 *
 * @param {Page} page - The page whose pointer is emulated.
 */
export async function emulateFinePointer(page: Page): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "pointer", value: "fine" },
      { name: "any-pointer", value: "fine" },
      { name: "hover", value: "hover" },
      { name: "any-hover", value: "hover" },
    ],
  });
  // The override must be in effect in the page, or a fine-pointer scenario would test the wrong pointer.
  const fine = await page.evaluate(() => matchMedia("(pointer: fine)").matches);
  if (!fine) {
    throw new Error("the browser did not report a fine pointer");
  }
}

export interface CodexRoomMeasure {
  room: "codex";
  width: number;
  height: number;
  header: number;
  gapHeaderToConversation: number;
  conversation: number;
  gapConversationToComposer: number;
  composer: number;
  space: number;
  conversationShare: number;
}

export interface FamilyRoomMeasure extends Omit<CodexRoomMeasure, "room"> {
  room: "family";
}

/**
 * The header's names in screen order: boxes within 8 pixels of one row read left to right, and rows read top to bottom.
 * The tab order must match, or Tab would jump across the header.
 *
 * @param {readonly Readonly<{ name: string; top: number; left: number }>[]} parts - The header parts with their names and positions.
 * @returns {string[]} The part names in screen order.
 */
export function inScreenOrder(
  parts: readonly Readonly<{ name: string; top: number; left: number }>[],
): string[] {
  const rowTolerancePx = 8;
  return parts
    .toSorted((a, b) =>
      Math.abs(a.top - b.top) > rowTolerancePx
        ? a.top - b.top
        : a.left - b.left,
    )
    .map((part) => part.name);
}

/**
 * The width and height of a viewport spec such as "narrow 320x568".
 *
 * @param {string} spec - A viewport spec such as "narrow 320x568".
 * @returns {{ width: number; height: number }} The viewport's width and height.
 */
export function parseViewport(spec: string): { width: number; height: number } {
  const sizes = /^\w+ (?<width>\d+)x(?<height>\d+)$/u.exec(spec)?.groups;
  if (sizes === undefined) {
    throw new Error(`unreadable viewport ${JSON.stringify(spec)}`);
  }
  return { height: Number(sizes["height"]), width: Number(sizes["width"]) };
}

/**
 * A busy Codex turn leaves the message box read-only, so focus stays in it. A model that is not available disables it.
 * The box is locked when either attribute is set.
 *
 * @param {Locator} composer - The message box.
 */
export async function expectComposerLocked(composer: Locator): Promise<void> {
  await expect
    .poll(async () =>
      composer.evaluate((element) => {
        if (!(element instanceof HTMLTextAreaElement)) {
          return false;
        }
        return element.disabled || element.readOnly;
      }),
    )
    .toBe(true);
}
