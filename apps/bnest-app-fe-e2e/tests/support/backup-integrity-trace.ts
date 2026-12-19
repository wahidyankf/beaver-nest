import type { Page } from "@playwright/test";
import { focusDescriptor } from "./backup-integrity-page";

// How the Schedules page sits around its `Backup files` label: the reading order, the tab
// stops, and the reflow at the viewport a journey set. The label is found by the helpers
// `backup-integrity-page.ts` installed in the page, so a trace is installed first.

export interface ReadingOrder {
  afterLastResult: boolean;
  beforeForms: boolean;
}

export interface TabWalk {
  domOrder: string[];
  insideLabel: string[];
  stops: string[];
}

export interface ProblemLayout {
  readonly clipped: boolean;
  readonly left: number;
  readonly right: number;
  readonly text: string;
  readonly visible: boolean;
  readonly wraps: boolean;
}

// Whether the label comes after the row's `Last result` term and before the page's forms.
export async function readingOrder(page: Page): Promise<ReadingOrder> {
  return page.evaluate(() => {
    const row = document.querySelector(
      '[data-schedule-key="prod-sqlite-backup-daily"]',
    );
    const terms = [...(row?.querySelectorAll("dt") ?? [])];
    const label = terms.find(
      (term) => term.textContent.trim() === "Backup files",
    );
    const last = terms.find(
      (term) => term.textContent.trim() === "Last result",
    );
    const form = document.querySelector('form[phx-submit="save_schedule"]');
    // Every element in document order: an element follows another when it comes later in it.
    const documentOrder = [...document.querySelectorAll("*")];
    return {
      afterLastResult:
        label !== undefined &&
        last !== undefined &&
        documentOrder.indexOf(label) > documentOrder.indexOf(last),
      beforeForms:
        label !== undefined &&
        form !== null &&
        documentOrder.indexOf(form) > documentOrder.indexOf(label),
    };
  });
}

const focusableSelector =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Which of the page's focusable controls holds focus, in document order, or -1 for none.
async function focusedControl(page: Page): Promise<number> {
  return page.evaluate((selector) => {
    const focusable = [...document.querySelectorAll(selector)].filter(
      (element) => element.getClientRects().length > 0,
    );
    const active = document.activeElement;
    return active === null ? -1 : focusable.indexOf(active);
  }, focusableSelector);
}

// The page's focusable controls in document order, those inside the label among them.
async function focusableControls(
  page: Page,
): Promise<{ domOrder: string[]; labelStops: string[] }> {
  return page.evaluate((selector) => {
    const helpers = globalThis.bnestBackupLabel;
    if (helpers === undefined) {
      throw new Error("the backup label helpers are not installed");
    }
    const item = helpers.item();
    const focusable = [...document.querySelectorAll(selector)].filter(
      (element) => element.getClientRects().length > 0,
    );
    const active = document.activeElement;
    if (active instanceof HTMLElement || active instanceof SVGElement) {
      active.blur();
    }
    window.scrollTo(0, 0);
    return {
      domOrder: focusable.map((element) => helpers.describe(element)),
      labelStops: focusable
        .filter((element) => item?.contains(element) ?? false)
        .map((element) => helpers.describe(element)),
    };
  }, focusableSelector);
}

async function focusIsInsideLabel(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const helpers = globalThis.bnestBackupLabel;
    if (helpers === undefined) {
      throw new Error("the backup label helpers are not installed");
    }
    return helpers.item()?.contains(document.activeElement) ?? false;
  });
}

// Presses Tab until every focusable control of the page has been reached and names each stop,
// next to the controls the page holds in document order and the stops that fall inside the
// label. A control made of segments, such as a time input, takes one press per segment and is
// one stop, so a press that stays on the same control does not count.
export async function walkTabStops(page: Page): Promise<TabWalk> {
  const { domOrder, labelStops } = await focusableControls(page);
  const stops: string[] = [];
  const insideLabel = [...labelStops];
  const segmentsPerControl = 4;
  let previous = -1;
  for (
    let press = 0;
    stops.length < domOrder.length &&
    press < domOrder.length * segmentsPerControl;
    press += 1
  ) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each press moves focus from where the last one left it.
    await page.keyboard.press("Tab");
    // oxlint-disable-next-line eslint/no-await-in-loop -- the stop is read before the next press moves it.
    const control = await focusedControl(page);
    if (control !== -1 && control === previous) {
      continue;
    }
    previous = control;
    // oxlint-disable-next-line eslint/no-await-in-loop -- same.
    const current = await focusDescriptor(page);
    stops.push(current);
    // oxlint-disable-next-line eslint/no-await-in-loop -- same.
    if (await focusIsInsideLabel(page)) {
      insideLabel.push(current);
    }
  }
  return { domOrder, insideLabel, stops };
}

export async function pageOverflow(page: Page): Promise<number> {
  return page.evaluate(() =>
    Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
  );
}

// For each problem line: visible, inside the viewport, wrapped and not clipped.
export async function problemLayouts(page: Page): Promise<ProblemLayout[]> {
  return page.evaluate(() => {
    const helpers = globalThis.bnestBackupLabel;
    if (helpers === undefined) {
      throw new Error("the backup label helpers are not installed");
    }
    const lines = [...(helpers.item()?.querySelectorAll("dd li") ?? [])];
    return lines.map((line) => {
      const box = line.getBoundingClientRect();
      const style = getComputedStyle(line);
      let clipped =
        style.textOverflow === "ellipsis" ||
        line.scrollWidth > line.clientWidth + 1;
      for (
        let ancestor = line.parentElement;
        ancestor !== null && ancestor !== document.documentElement;
        ancestor = ancestor.parentElement
      ) {
        if (
          getComputedStyle(ancestor).overflowX !== "visible" &&
          ancestor.scrollWidth > ancestor.clientWidth + 1
        ) {
          clipped = true;
        }
      }
      return {
        clipped,
        left: box.left,
        right: box.right,
        text: helpers.text(line.textContent),
        visible:
          box.width > 0 && box.height > 0 && style.visibility !== "hidden",
        wraps: !["nowrap", "pre"].includes(style.whiteSpace),
      };
    });
  });
}
