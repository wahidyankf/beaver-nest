import { expect, type Page } from "@playwright/test";

// Deterministic geometry guards for the Codex chat layout. Each helper reads rendered boxes at the viewport the scenario
// set, so a layout invariant is proven by numbers, never by a screenshot or a person's judgement alone. Shared by every
// layout scenario: a new control or a new viewport uses these helpers, not a copy of their logic.

/** The touch target every control keeps, in CSS pixels: the shared `--touch-min` token (2.75 rem at 16 px). */
export const TOUCH_TARGET_PX = 44;

/** The controls a finger can reach: buttons, fields, links and menu items. */
const CONTROLS =
  "button, input:not([type=hidden]), textarea, select, a[href], [role=menuitem]";
const CONVERSATION = "#chat-conversation";

/** Every visible control inside `scope` is at least 44 by 44 CSS pixels. Hidden controls (a closed menu, a hidden file input) take no box and are not measured. */
export async function expectTapTargets(
  page: Page,
  scope: string,
): Promise<void> {
  const controls = await page
    .locator(scope)
    .locator(CONTROLS)
    .evaluateAll((elements) =>
      elements.flatMap((element) => {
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
          (element.textContent ?? "").trim();
        return [{ name, width: box.width, height: box.height }];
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

/** The page does not scroll sideways, and neither does `scope` (when given). A row that scrolls inside itself is not a sideways page scroll. */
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

/** The conversation scroller is at least `minRatio` of the window's height and at least `minPx` CSS pixels tall. */
export async function expectConversationBudget(
  page: Page,
  minRatio: number,
  minPx: number,
): Promise<void> {
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error("the viewport is not set");
  const box = await page.locator(CONVERSATION).boundingBox();
  if (box === null) throw new Error("the conversation is not on screen");

  const wanted = Math.max(minRatio * viewport.height, minPx);
  expect(
    box.height,
    `the conversation is ${box.height} px of a ${viewport.height} px screen`,
  ).toBeGreaterThanOrEqual(wanted);
}

/** The composer takes at most `maxRatio` of the window's height. */
export async function expectComposerShare(
  page: Page,
  scope: string,
  maxRatio: number,
): Promise<void> {
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error("the viewport is not set");
  const box = await page.locator(scope).boundingBox();
  if (box === null) throw new Error(`${scope} is not on screen`);

  expect(
    box.height,
    `the composer is ${box.height} px of a ${viewport.height} px screen`,
  ).toBeLessThanOrEqual(maxRatio * viewport.height);
}
