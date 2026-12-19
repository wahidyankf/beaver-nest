import {
  activePage,
  declareScrollRegion,
  declareTallRow,
  HISTORY_HEIGHT_PX,
  heightOfText,
  isRendered,
  otherMember,
  post,
} from "./support/browser_room";
import { recall } from "./support/scenario_memory";
import {
  SCROLL_SELECTORS,
  TALL_MARKER,
  TALL_ROW_PX,
  WIDE_BODIES,
  describeFocus,
  assertThat,
  focusedElement,
  isNamed,
  linkNamed,
  pressAndRemember,
  rowWithBody,
  step,
  stopsIn,
} from "./family_chat_keyboard_support";
import type { LastPress } from "./family_chat_keyboard_support";

/** More presses than any focus walk in these scenarios takes. */
const CONTROL_PRESSES_MAX = 8;
const MESSAGE_PRESSES_MAX = 40;

// --- Given: what the history holds ------------------------------------------------

step("the history holds {int} messages, each with a link", (count) => {
  for (let index = 0; index < Number(count); index += 1) {
    post({
      body: `Note ${index} [link ${index}](https://example.test/${index})`,
      sender: otherMember("Ayah"),
    });
  }
});

step(
  "the history holds {int} messages and a message taller than the window follows them",
  (count) => {
    for (let index = 0; index < Number(count); index += 1) {
      post({ body: `Note ${index}`, sender: otherMember("Ayah") });
    }
    declareTallRow(TALL_MARKER, TALL_ROW_PX);
    const tall = post({
      body: `Tall note ${TALL_MARKER}`,
      sender: otherMember("Ayah"),
    });
    // The layout's own lookup must give this message's stored text a height taller than the window. If the marker
    // is missing from the text, the lookup falls back to the ordinary row and this fails.
    const height = heightOfText(tall.body);
    assertThat(
      height > HISTORY_HEIGHT_PX,
      `the tall message is ${height} px, not taller than the ${HISTORY_HEIGHT_PX} px window`,
    );
  },
);

step("{word} has sent a wide {string} message", (sender, kind) => {
  const body = WIDE_BODIES[kind];
  if (body === undefined) {
    throw new Error(`no wide message is named ${kind}`);
  }
  const selector = SCROLL_SELECTORS[kind];
  if (selector === undefined) {
    throw new Error(`${kind} is not a scroll region`);
  }
  declareScrollRegion(selector, "wide");
  post({ body, sender: otherMember(sender) });
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Tab and Shift+Tab pass through message content without a trap
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Keys inside message content keep their own meaning
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A diagram in an older message can be reached from the keyboard on a phone
step("the {string} in the message is wider than its box", (kind) => {
  const selector = SCROLL_SELECTORS[kind];
  if (selector === undefined) {
    throw new Error(`${kind} is not a scroll region`);
  }
  declareScrollRegion(selector, "wide");
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A table or code block that fits is not a tab stop
step("the {string} in the message fits its box", (kind) => {
  const selector = SCROLL_SELECTORS[kind];
  if (selector === undefined) {
    throw new Error(`${kind} is not a scroll region`);
  }
  declareScrollRegion(selector, "fits");
});

// --- When: the keys ----------------------------------------------------------------

step("the visitor presses {string}", async (combo) => {
  await pressAndRemember(combo);
});

step(
  "the visitor presses {string} until keyboard focus is on {string}",
  async (key, name) => {
    const page = activePage();
    for (let press = 0; press < CONTROL_PRESSES_MAX; press += 1) {
      const active = page.document.activeElement;
      if (active !== null && isNamed(active, name)) {
        return;
      }
      // oxlint-disable-next-line eslint/no-await-in-loop -- each key press must land before the next one is read, because focus moves with every press
      await pressAndRemember(key);
    }
    const active = page.document.activeElement;
    assertThat(
      active !== null && isNamed(active, name),
      `${key} never moved keyboard focus to ${JSON.stringify(name)}; focus is on ${describeFocus(active)}`,
    );
  },
);

// --- Then: where focus is, and what the page did with the key -----------------------

step("keyboard focus is on {string}", (name) => {
  const active = focusedElement(activePage());
  assertThat(
    isNamed(active, name),
    `keyboard focus is on ${describeFocus(active)}, not ${JSON.stringify(name)}`,
  );
});

step("keyboard focus is on the message {string}", (text) => {
  const page = activePage();
  const active = focusedElement(page);
  assertThat(
    active === rowWithBody(page, text),
    `keyboard focus is on ${describeFocus(active)}, not the message ${JSON.stringify(text)}`,
  );
});

step("keyboard focus is outside the history", () => {
  const page = activePage();
  const active = page.document.activeElement;
  assertThat(
    active === null || !page.elements.list.contains(active),
    `keyboard focus is still in the history, on ${describeFocus(active)}`,
  );
});

// Presses the key until the named message is the one keyboard stop. The room's count of messages is not fixed (a shared
// room holds earlier messages), so the press count is not part of the claim.
step(
  "the visitor presses {string} until the message {string} is the keyboard stop",
  async (combo, text) => {
    for (let press = 0; press < MESSAGE_PRESSES_MAX; press += 1) {
      const stops = stopsIn(activePage());
      if (stops.length === 1 && (stops[0]?.textContent ?? "").includes(text)) {
        return;
      }

      // oxlint-disable-next-line eslint/no-await-in-loop -- each key press must land before the next one is read, because focus moves with every press
      await pressAndRemember(combo);
    }
    throw new Error(`the keyboard stop never reached ${JSON.stringify(text)}`);
  },
);

step("the message {string} is the keyboard stop", (text) => {
  const page = activePage();
  const row = rowWithBody(page, text);
  const stops = stopsIn(page);
  assertThat(
    stops.length === 1 && stops[0] === row,
    `the keyboard stop is on ${stops.map((stop) => describeFocus(stop)).join(", ") || "no message"}, not ${JSON.stringify(text)}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Only the focused message's links are reachable
step("exactly one link in the history is a tab stop", () => {
  const page = activePage();
  const reachable = [
    ...page.elements.list.querySelectorAll<HTMLAnchorElement>("a[href]"),
  ].filter((link) => link.tabIndex >= 0);
  assertThat(
    reachable.length === 1,
    `${reachable.length} links in the history are tab stops`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Tab moves from a message into its links and opens one
step("the link {string} opens its address in a new tab", (text) => {
  const press = recall<LastPress>("lastPress");
  const link = linkNamed(activePage(), text);
  assertThat(
    press.key === "Enter" && press.target === link,
    `the last key was ${press.key} on ${describeFocus(press.target)}, not Enter on the link`,
  );
  assertThat(
    !press.defaultPrevented,
    "the page cancelled Enter, so the link would not open",
  );
  assertThat(
    link.getAttribute("target") === "_blank" &&
      (link.getAttribute("rel") ?? "").includes("noopener"),
    `the link ${link.outerHTML} does not open in a new tab`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The diagram source opens from the keyboard
step("the diagram source is shown", () => {
  const page = activePage();
  const details = page.elements.list.querySelector<HTMLElement>(
    ".bnest-diagram-source",
  );
  const code = details?.querySelector<HTMLElement>("pre");
  assertThat(
    details?.hasAttribute("open") === true,
    "the diagram source is closed",
  );
  assertThat(
    code !== null && code !== undefined && isRendered(code),
    "the diagram source is open but not shown",
  );
});
