import { activePage, messageRows } from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import { GAP } from "../../js/family_chat/menu_anchor.js";
import { asDom } from "../support/boundary";
import {
  FOCUS_RING_SUFFIXES,
  bodyNumberOf,
  describeFocus,
  assertThat,
  focusRingDeclared,
  focusedElement,
  isNamed,
  pressAndRemember,
  step,
  stopsIn,
} from "./family_chat_keyboard_support";
import type { LastPress } from "./family_chat_keyboard_support";

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A wide table, code block or diagram can be scrolled from the keyboard
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A scrolled diagram can be scrolled from the keyboard
step("the {string} is scrolled to the right", (name) => {
  const press = recall<LastPress>("lastPress");
  assertThat(
    press.key === "ArrowRight" &&
      press.target !== null &&
      isNamed(press.target, name),
    `the last key was ${press.key} on ${describeFocus(press.target)}, not ArrowRight on the ${name}`,
  );
  // Happy-dom does not scroll. What the page can do is decline to cancel the key, which leaves the browser to
  // scroll the focused region; the Playwright adapter measures the scroll itself.
  assertThat(
    !press.defaultPrevented,
    `the page cancelled ArrowRight on the ${name}`,
  );
  const element = asDom<HTMLElement>(press.target);
  assertThat(
    element.scrollWidth > element.clientWidth,
    `the ${name} is not wider than its box, so it has nothing to scroll`,
  );
});

step("the {string} shows a visible focus ring", (name) => {
  const active = focusedElement(activePage());
  assertThat(
    isNamed(active, name),
    `focus is on ${describeFocus(active)}, not the ${name}`,
  );
  assertThat(
    focusRingDeclared(FOCUS_RING_SUFFIXES[name] ?? ""),
    `the stylesheet declares no visible focus ring for the ${name}`,
  );
});

// --- Keyboard moves bring the focused message into view (family_chat.feature, "Keyboard reach of the message history")

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The action menu opened from the keyboard sits beside its message
step("the history is laid out on the screen", () => {
  // The room opens at its newest message, with the history scrolled to the bottom of its modelled layout. The menu's
  // placement reads the screen size from globalThis, which in this harness is not the room's own window, so the
  // room's screen size is mirrored there, as a browser has the two as one.
  const page = activePage();
  for (const key of ["innerWidth", "innerHeight"] as const) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value: page.window[key],
      writable: true,
    });
  }
  const { history } = page.elements;
  assertThat(
    history.scrollHeight > history.clientHeight,
    "the history does not overflow its window",
  );
  assertThat(
    history.scrollTop + history.clientHeight >= history.scrollHeight - 1,
    "the room did not open at its newest message",
  );
});

step("the visitor presses {string} {int} times", async (combo, count) => {
  for (let press = 0; press < Number(count); press += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each key press must land before the next one is read, because focus moves with every press
    await pressAndRemember(combo);
  }
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message taller than the window shows its top when focus reaches it
step("the top of the focused message is inside the visible history", () => {
  // A message taller than the window cannot fit in it, so its top edge is what the reader must see first.
  const page = activePage();
  const focused = focusedElement(page);
  const frame = page.elements.history.getBoundingClientRect();
  const row = focused.getBoundingClientRect();
  assertThat(
    row.top >= frame.top && row.top < frame.bottom,
    `the focused message's top is ${row.top}, outside a history from ${frame.top} to ${frame.bottom}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The keys that move focus through the history bring the focused message into view
step("the focused message is the message with the number {int}", (number) => {
  const actual = bodyNumberOf(focusedElement(activePage()));
  assertThat(
    actual === Number(number),
    `the focused message is number ${actual ?? "none"}, not ${number}`,
  );
});

step("the focused message is not the newest message", () => {
  // Proves the arrow presses moved focus away from the newest message, so a later End press is what brings it back.
  const page = activePage();
  const rows = messageRows(page);
  const newest = rows.at(-1);
  const focused = focusedElement(page);
  assertThat(
    newest !== undefined &&
      rows.length > 1 &&
      focused !== newest &&
      rows.includes(asDom<HTMLElement>(focused)),
    `keyboard focus is on the newest of ${rows.length} messages, or on no message`,
  );
});

step("the focused message is the tall message", () => {
  const body =
    focusedElement(activePage()).querySelector(
      '[data-role="family-chat-message-body"]',
    )?.textContent ?? "";
  assertThat(
    body.includes("Tall note"),
    `keyboard focus is not on the tall message, its body is ${JSON.stringify(body)}`,
  );
});

step("the history's position is noted", () => {
  remember("noted history position", activePage().elements.history.scrollTop);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message already in view does not move the history
step("the history has not moved since its position was noted", () => {
  const noted = recall<number>("noted history position");
  const now = activePage().elements.history.scrollTop;
  assertThat(now === noted, `the history moved from ${noted} to ${now}`);
});

step("the focused message is inside the visible history", () => {
  const page = activePage();
  const focused = focusedElement(page);
  const frame = page.elements.history.getBoundingClientRect();
  const row = focused.getBoundingClientRect();
  assertThat(
    row.top >= frame.top && row.bottom <= frame.bottom,
    `the focused message spans ${row.top} to ${row.bottom} in a history from ${frame.top} to ${frame.bottom}`,
  );
});

step(
  "the message action menu is beside the focused message inside the screen",
  () => {
    // Enter moves focus into the menu, so the message is read as the history's tab stop.
    const page = activePage();
    const [message] = stopsIn(page);
    const host = page.document.querySelector<HTMLElement>(
      '[data-role="family-chat-message-actions"]',
    );
    if (!message) {
      throw new Error("the history has no tab stop");
    }
    if (!host) {
      throw new Error("no action menu is open");
    }
    // oxlint-disable-next-line unicorn/prefer-number-coercion -- parseFloat reads the number in a CSS length such as "12px"; Number would reject the unit
    const top = Number.parseFloat(host.style.getPropertyValue("--fc-menu-top"));
    const box = message.getBoundingClientRect();
    assertThat(
      top >= box.top - GAP && top <= box.bottom + GAP,
      `the menu's top is ${top}, beside a message that spans ${box.top} to ${box.bottom}`,
    );
    // The menu's top edge is on the screen. Its bottom edge depends on its laid-out height, which only Chromium
    // measures; the Playwright row checks both edges.
    const screen = globalThis.innerHeight;
    assertThat(
      top >= 0 && top <= screen,
      `the menu's top is ${top} on a ${screen} px screen`,
    );
  },
);
