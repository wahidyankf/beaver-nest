import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

// Deterministic geometry guards for the Codex chat layout. Each helper reads rendered boxes at the viewport the scenario
// set, so a layout invariant is proven by numbers, never by a screenshot or a person's judgement alone. Shared by every
// layout scenario: a new control or a new viewport uses these helpers, not a copy of their logic.

/** The touch target every control keeps, in CSS pixels: the shared `--touch-min` token (2.75 rem at 16 px). */
export const TOUCH_TARGET_PX = 44;

/** The controls a finger can reach: buttons, fields, links and menu items. */
const CONTROLS =
  "button, input:not([type=hidden]), textarea, select, a[href], [role=menuitem]";
const CONVERSATION = "#chat-conversation";

/**
 * Every visible control inside `scope` is at least 44 by 44 CSS pixels. Hidden controls (a closed menu, a hidden file input) take no box and are not measured.
 *
 * @param {Page} page - The page under test.
 * @param {string} scope - The selector of the area whose controls are measured.
 */
export async function expectTapTargets(
  page: Page,
  scope: string,
): Promise<void> {
  const controls = await page
    .locator(scope)
    .locator(CONTROLS)
    .evaluateAll((elements: readonly (HTMLElement | SVGElement)[]) =>
      elements.flatMap((element: HTMLElement | SVGElement) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        if (
          style.display === "none" ||
          style.visibility === "hidden" ||
          box.width === 0 ||
          box.height === 0
        ) {
          return [];
        }
        const name =
          element.getAttribute("aria-label") ??
          element.dataset["role"] ??
          element.textContent.trim();
        return [{ height: box.height, name, width: box.width }];
      }),
    );

  expect(controls.length, `no visible control in ${scope}`).toBeGreaterThan(0);
  for (const control of controls) {
    expect(
      control.width,
      `${control.name} is ${control.width} px wide`,
    ).toBeGreaterThanOrEqual(TOUCH_TARGET_PX);
    expect(
      control.height,
      `${control.name} is ${control.height} px tall`,
    ).toBeGreaterThanOrEqual(TOUCH_TARGET_PX);
  }
}

/**
 * The page does not scroll sideways, and neither does `scope` (when given). A row that scrolls inside itself is not a sideways page scroll.
 *
 * @param {Page} page - The page under test.
 * @param {string} [scope] - The selector of an area that must not scroll sideways either.
 */
export async function expectNoHorizontalOverflow(
  page: Page,
  scope?: string,
): Promise<void> {
  const pageOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(pageOverflow, "the page scrolls sideways").toBeLessThanOrEqual(0);

  if (scope !== undefined) {
    const scopeOverflow = await page
      .locator(scope)
      .evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(scopeOverflow, `${scope} scrolls sideways`).toBeLessThanOrEqual(0);
  }
}

/**
 * The box of the first `selector` once it is rendered. LiveView draws some controls after the page connects and its
 * assigns load, so a box read earlier is a missing element, not a layout result. Web-first waiting (the expectation)
 * retries until the element is visible, then the box is read.
 *
 * @param {Page} page - The page under test.
 * @param {string} selector - The selector of the element.
 * @returns {Promise<{ x: number; y: number; width: number; height: number }>} The element's box once it is rendered.
 */
export async function renderedBox(
  page: Page,
  selector: string,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const locator = page.locator(selector);
  await expect(locator, `${selector} is not rendered once`).toHaveCount(1);
  await expect(locator, `${selector} is not rendered`).toBeVisible();
  // A LiveView DOM patch can land between the wait and the read and replace the node, so boundingBox() can return null.
  // The rectangle is read in the page instead, on the node that is there when it is read.
  return locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { height: rect.height, width: rect.width, x: rect.x, y: rect.y };
  });
}

/**
 * The conversation scroller is at least `minRatio` of the window's height and at least `minPx` CSS pixels tall.
 *
 * @param {Page} page - The page under test.
 * @param {number} minRatio - The least share of the window's height.
 * @param {number} minPx - The least height in CSS pixels.
 */
export async function expectConversationBudget(
  page: Page,
  minRatio: number,
  minPx: number,
): Promise<void> {
  const viewport = page.viewportSize();
  if (viewport === null) {
    throw new Error("the viewport is not set");
  }
  const box = await renderedBox(page, CONVERSATION);

  const wanted = Math.max(minRatio * viewport.height, minPx);
  expect(
    box.height,
    `the conversation is ${box.height} px of a ${viewport.height} px screen`,
  ).toBeGreaterThanOrEqual(wanted);
}

/**
 * The composer takes at most `maxRatio` of the window's height.
 *
 * @param {Page} page - The page under test.
 * @param {string} scope - The selector of the composer.
 * @param {number} maxRatio - The largest share of the window's height.
 */
export async function expectComposerShare(
  page: Page,
  scope: string,
  maxRatio: number,
): Promise<void> {
  const viewport = page.viewportSize();
  if (viewport === null) {
    throw new Error("the viewport is not set");
  }
  const box = await renderedBox(page, scope);

  expect(
    box.height,
    `the composer is ${box.height} px of a ${viewport.height} px screen`,
  ).toBeLessThanOrEqual(maxRatio * viewport.height);
}

/**
 * The top and bottom edges of every control in `selectors` are within `tolerancePx` of the first control's.
 *
 * @param {Page} page - The page under test.
 * @param {readonly string[]} selectors - The selectors of the controls in the row.
 * @param {number} tolerancePx - The largest allowed difference in CSS pixels.
 */
export async function expectRowEdgesAligned(
  page: Page,
  selectors: readonly string[],
  tolerancePx: number,
): Promise<void> {
  const edges = await Promise.all(
    selectors.map(async (selector) => {
      const box = await renderedBox(page, selector);
      return { bottom: box.y + box.height, selector, top: box.y };
    }),
  );

  const [first, ...rest] = edges;
  if (first === undefined) {
    throw new Error("no control to align");
  }
  for (const edge of rest) {
    expect(
      Math.abs(edge.top - first.top),
      `${edge.selector} top edge vs ${first.selector}`,
    ).toBeLessThanOrEqual(tolerancePx);
    expect(
      Math.abs(edge.bottom - first.bottom),
      `${edge.selector} bottom edge vs ${first.selector}`,
    ).toBeLessThanOrEqual(tolerancePx);
  }
}

/**
 * The space between the facing sides of two side-by-side controls is at least `minPx` CSS pixels.
 *
 * @param {Page} page - The page under test.
 * @param {string} first - The selector of the left control.
 * @param {string} second - The selector of the right control.
 * @param {number} minPx - The least gap in CSS pixels.
 */
export async function expectMinGap(
  page: Page,
  first: string,
  second: string,
  minPx: number,
): Promise<void> {
  const a = await renderedBox(page, first);
  const b = await renderedBox(page, second);

  const [left, right] = a.x <= b.x ? [a, b] : [b, a];
  const gap = right.x - (left.x + left.width);
  expect(
    gap,
    `${first} and ${second} are ${gap} px apart`,
  ).toBeGreaterThanOrEqual(minPx);
}

/**
 * Applies a wide font to every element, the way CI's fallback font lays the composer out: its text is wider than the
 * local font's, so the placeholder and the Attach label take more room in the narrow row. Letter spacing widens text in
 * any font the browser has, so the result does not depend on which fonts are installed. 0.4em is a stress wider than
 * CI's font: on the current CSS the empty box grows to 76 or 100 px at 320, 360 and 390 wide, while 0.12em
 * reproduces CI's 76 px at 320 alone.
 *
 * @param {Page} page - The page under test.
 */
export async function applyWideFont(page: Page): Promise<void> {
  await page.addStyleTag({
    content: "* { letter-spacing: 0.4em !important; }",
  });
  await page.evaluate(async () => document.fonts.ready);
}
