import { STATUS } from "../../js/family_chat/outbox.js";
import {
  AUTHENTICATED_MARKER,
  loadServiceWorker,
} from "../support/service_worker";
import {
  activePage,
  clickOn,
  computedStyleOf,
  device,
  hidden,
  isRendered,
  openRoomPage,
  post,
  pressKey,
  ROOM_PATH,
  rowFor,
  sendThroughComposer,
  server,
  settle,
  tabOrder,
  visitor,
  waitFor,
} from "./support/browser_room";
import type { Page } from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import { asDom, asDouble } from "../support/boundary";
import {
  ayah,
  ensureConversation,
  assertThat,
  expectStatus,
  step,
} from "./family_chat_steps_base.steps";

/** A percentage of a whole. */
const PERCENT = 100;
/** The root font size the shipped CSS assumes. */
const ROOT_FONT_PX = 16;

// --- Rule: Push permission UX and no authenticated caching ------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The room shows the correct push permission state
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The room shows that notifications are blocked
step("the visitor's device reports push state {string}", (state) => {
  device().push = asDouble<ReturnType<typeof device>["push"]>(state);
  if (state === "subscription active") {
    server().pushBindings.set(visitor().id, true);
  }
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A member disables notifications from the room
step("the room shows the control {string}", async (text) => {
  const control = activePage().elements.pushControl;
  // The compact header shows a short label and keeps the full text as the
  // accessible name; the control reads as either one.
  await waitFor(
    () =>
      (control.getAttribute("aria-label") ?? control.textContent.trim()) ===
      text,
    `the push control to read ${JSON.stringify(text)} (it reads ${JSON.stringify(control.getAttribute("aria-label") ?? control.textContent.trim())})`,
  );
});

step(
  "a visitor opens {string} with an active push subscription",
  async (pathname) => {
    device().push = "subscription active";
    server().pushBindings.set(visitor().id, true);
    ensureConversation();
    const page = await openRoomPage({ pathname });
    await waitFor(
      () => !hidden(page.elements.pushDisable),
      "the room to offer turning notifications off",
    );
  },
);

step("the visitor selects {string}", async (label) => {
  const page = activePage();
  // The compact header shows short labels and keeps the full text as the
  // accessible name; either one selects the control.
  const control = [page.elements.pushControl, page.elements.pushDisable].find(
    (button) =>
      (button.textContent.trim() === label ||
        button.getAttribute("aria-label") === label) &&
      isRendered(button),
  );
  if (!control) {
    throw new Error(`the room offers no ${JSON.stringify(label)}`);
  }
  await clickOn(control);
  await settle();
});

step("a visitor has exchanged messages", async () => {
  const worker = loadServiceWorker();
  await worker.install();
  await worker.activate();
  device().serviceWorker = worker;
  ensureConversation();
  await openRoomPage();
  const id = await sendThroughComposer("Cache probe from the visitor");
  assertThat(id !== null, "the room refused to queue the message");
  await expectStatus(id ?? "", STATUS.SENT);
  const reply = post({ body: "Cache probe from Ayah", sender: ayah() });
  await waitFor(() => rowFor(reply.id) !== null, "the reply to arrive");
});

step("the visitor opens the room while offline", async () => {
  const worker = device().serviceWorker;
  if (!worker) {
    throw new Error("no service worker is installed");
  }
  worker.online = false;
  const response = await worker.fetch(ROOM_PATH, { mode: "navigate" });
  remember("offlineAnswered", response !== null);
  remember("offlinePage", (await response?.text()) ?? "");
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Opening the room offline shows no signed-in messages from the device's saved copy
step("the page shows no messages and no signed-in content", () => {
  // The positive control: the worker answered the offline navigation at all.
  assertThat(
    recall<boolean>("offlineAnswered"),
    "the worker answered no offline navigation",
  );
  const html = recall<string>("offlinePage");
  assertThat(
    !html.includes(AUTHENTICATED_MARKER),
    "the offline page holds signed-in content",
  );
  assertThat(
    !html.includes("Cache probe"),
    "the offline page shows a message the visitor exchanged",
  );
});

// --- Rule: Responsive and accessible presentation ------------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Typing right after choosing Reply reaches the message input
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Every control in the room is reachable by keyboard with a visible focus indicator
step("the viewport is set to {string}", (description) => {
  const match = /(?<width>\d+)x(?<height>\d+)(?:\s+(?<zoom>\d+)%)?/u.exec(
    description,
  );
  if (!match) {
    throw new Error(`unreadable viewport ${description}`);
  }
  const zoom = match[3] === undefined ? 1 : Number(match[3]) / PERCENT;
  // Zooming in is a narrower viewport in CSS pixels.
  device().viewport = {
    deviceScaleFactor: zoom,
    height: Math.round(Number(match[2]) / zoom),
    width: Math.round(Number(match[1]) / zoom),
  };
});

/**
 * Every control a member can operate in the room, outside the message rows.
 * @param {Page} page - The room page.
 * @returns {HTMLElement[]} The controls.
 */
function roomControls(page: Page): HTMLElement[] {
  const { room } = page.elements;
  if (!room) {
    throw new Error("no room is rendered");
  }
  const controls = [
    ...room.querySelectorAll<HTMLElement>(
      "a[href], button, textarea, input, select",
    ),
  ].filter(
    (element) =>
      !asDom<HTMLButtonElement>(element).disabled &&
      isRendered(element) &&
      element.closest('[data-role="family-chat-message"]') === null,
  );
  const stop = page.elements.list.querySelector<HTMLElement>(
    '[data-role="family-chat-message"][tabindex="0"]',
  );
  return stop ? [...controls, stop] : controls;
}

function hasFocusRing(element: HTMLElement): boolean {
  const style = computedStyleOf(element);
  const outline =
    style.outlineStyle !== "" &&
    style.outlineStyle !== "none" &&
    // oxlint-disable-next-line unicorn/prefer-number-coercion -- parseFloat reads the number in a CSS length such as "12px"; Number would reject the unit
    Number.parseFloat(style.outlineWidth || "0") > 0;
  const shadow = style.boxShadow !== "" && style.boxShadow !== "none";
  return outline || shadow;
}

step(
  "every control is reachable by keyboard with a visible focus indicator",
  async () => {
    const page = activePage();
    const [sheet] = [...page.document.styleSheets];
    assertThat(
      sheet !== undefined && sheet.cssRules.length > 0,
      "the shipped stylesheet did not load into the page",
    );
    const controls = roomControls(page);
    assertThat(controls.length > 0, "the room renders no controls");
    asDom<HTMLElement | null>(page.document.activeElement)?.blur();
    const reached = new Set<HTMLElement>();
    const order = tabOrder(page.document);
    for (let press = 0; press < order.length + 1; press += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each key press must land before the next one is read, because focus moves with every press
      await pressKey("Tab");
      const focused = asDom<HTMLElement | null>(page.document.activeElement);
      if (!focused) {
        continue;
      }
      reached.add(focused);
      assertThat(
        focused.matches(":focus-visible") && hasFocusRing(focused),
        `${focused.dataset["role"] ?? focused.tagName} shows no focus indicator ` +
          `(:focus-visible ${String(focused.matches(":focus-visible"))}, outline ` +
          `${JSON.stringify(computedStyleOf(focused).outline)})`,
      );
    }
    const missed = controls.filter((control) => !reached.has(control));
    assertThat(
      missed.length === 0,
      `Tab never reaches ${JSON.stringify(missed.map((control) => control.dataset["role"] ?? control.tagName))}`,
    );
  },
);

/**
 * A length the browser would resolve without layout, in CSS pixels.
 * @param {string} value - The declared length.
 * @returns {number | null} The length in pixels, or null.
 */
function absoluteLength(value: string): number | null {
  const match = /^(?<amount>-?[\d.]+)(?<unit>px|rem|em)$/u.exec(value.trim());
  if (!match) {
    return null;
  }
  const amount = Number(match[1]);
  return match[2] === "px" ? amount : amount * ROOT_FONT_PX;
}

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The room has no horizontal page scroll
step("no horizontal page scroll is present", () => {
  const page = activePage();
  const viewport = page.device.viewport.width;
  const win = page.window;
  assertThat(
    win.innerWidth === viewport,
    `the page is ${win.innerWidth} px wide, not ${viewport}`,
  );
  const { room } = page.elements;
  if (!room) {
    throw new Error("no room is rendered");
  }
  const roomStyle = win.getComputedStyle(asDouble<never>(room));
  assertThat(
    roomStyle.display !== "",
    "the shipped stylesheet did not apply to the room",
  );
  const tooWide: string[] = [];
  for (const element of [room, ...room.querySelectorAll<HTMLElement>("*")]) {
    if (!isRendered(element)) {
      continue;
    }
    const style = win.getComputedStyle(asDouble<never>(element));
    for (const property of ["width", "min-width"] as const) {
      const length = absoluteLength(style.getPropertyValue(property));
      if (length !== null && length > viewport) {
        tooWide.push(
          `${element.className || element.tagName} ${property}: ${style.getPropertyValue(property)}`,
        );
      }
    }
  }
  assertThat(
    tooWide.length === 0,
    `wider than the ${viewport} px viewport: ${tooWide.join(", ")}`,
  );
});
