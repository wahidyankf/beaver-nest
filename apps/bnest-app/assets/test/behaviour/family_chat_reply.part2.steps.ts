// Step bindings for the reply scenarios of
// specs/apps/bnest/app-fe/behaviours/family_chat.feature -- the `Message
// actions`, `Composing a reply`, `Reading a reply`, and `Keyboard reach of
// the message history` rules, plus the offline-queue and cross-revision
// rollback scenarios that carry a reply.
//
// Same room as `family_chat.steps.ts` (`support/browser_room.ts`): the
// production room booted from the shipped template, driven by the member's
// own pointer and keys.
import { asDouble } from "../support/boundary";
import {
  activePage,
  hidden,
  messageRows,
  pointerDown,
  pointerMove,
  pointerUp,
  pressKey,
  server,
  settle,
} from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import {
  expect,
  menuButtons,
  menuHost,
  messageElement,
  open,
  openMenuOn,
  requireTarget,
  step,
  targetId,
} from "./family_chat_reply.part1.steps";

/** Where the long press starts: inside the first message row. */
const PRESS_X = 40;
const PRESS_Y = 80;
/** One second, longer than a long press needs. */
const LONG_PRESS_MS = 1000;
/** The menu offers two choices. */
const MENU_CHOICES = 2;

step("the visitor opens the browser context menu on that message", async () => {
  const page = activePage();
  requireTarget().dispatchEvent(
    asDouble<Event>(
      new page.window.MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await settle();
});

step("the visitor activates the actions control on that message", async () => {
  await openMenuOn(requireTarget());
});

// The browser selects the message's text while the press is held, as a long press does. The hold's clearing is what the
// Then step after it judges.
step(
  "the visitor presses and holds for {int} milliseconds on that message while the browser selects its text",
  async (duration) => {
    const page = activePage();
    const element = requireTarget();
    pointerDown(element);
    const body = element.querySelector(
      '[data-role="family-chat-message-body"]',
    );
    if (!body) {
      throw new Error("the rendered message has no body");
    }
    const range = page.document.createRange();
    range.selectNodeContents(body);
    const selection = page.window.getSelection();
    selection.removeAllRanges();
    // The happy-dom selection takes its own Range class, which the DOM library's Range type does not match.
    selection.addRange(
      asDouble<Parameters<NonNullable<typeof selection>["addRange"]>[0]>(range),
    );
    page.clock.advance(Number(duration));
    await settle();
  },
);

step("no text is selected in the room", () => {
  const selection = activePage().window.getSelection();
  expect(
    selection.toString() === "",
    `the room has selected ${JSON.stringify(selection.toString())}`,
  );
});

step(
  "the visitor moves focus to the message and presses Enter on that message",
  async () => {
    requireTarget().focus();
    await pressKey("Enter");
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A member opens the message action menu
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Holding a message to open its menu clears the text the browser selects during the press
step("the message action menu opens for that message", () => {
  const host = menuHost();
  expect(!hidden(host), "the action menu did not open");
  expect(
    host.dataset["messageId"] === targetId(),
    `the menu opened for ${String(host.dataset["messageId"])}, not ${targetId()}`,
  );
});

step("keyboard focus is inside the menu", () => {
  const active = activePage().document.activeElement;
  expect(
    active !== null && menuHost().contains(active),
    "keyboard focus is not inside the menu",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Closing the menu returns focus to the message it came from
step("the message action menu is open for a committed message", async () => {
  await open([{ body: "Dinner is ready" }]);
  await openMenuOn(requireTarget());
});

step("the visitor presses Escape", async () => {
  await pressKey("Escape");
});

step("the menu closes", () => {
  expect(hidden(menuHost()), "the action menu is still open");
});

step("keyboard focus is on that same message", () => {
  expect(
    activePage().document.activeElement === requireTarget(),
    "keyboard focus did not return to the message the menu came from",
  );
});

step(
  "the visitor presses a message and moves more than {int} pixels before releasing",
  async (tolerance) => {
    const page = activePage();
    const [element] = messageRows(page);
    if (!element) {
      throw new Error("the room shows no message to press");
    }
    pointerDown(element, { clientX: PRESS_X, clientY: PRESS_Y });
    pointerMove(element, {
      clientX: PRESS_X,
      clientY: PRESS_Y + Number(tolerance) + 1,
    });
    page.clock.advance(LONG_PRESS_MS);
    pointerUp(element);
    await settle();
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A press that turns into a scroll does not open the menu
step("no action menu opens", () => {
  expect(hidden(menuHost()), "a menu opened for a press that became a scroll");
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Only one menu is open at a time
step("the message action menu is open for one committed message", async () => {
  await open([
    { body: "Dinner is ready" },
    { body: "On my way", from: "visitor" },
  ]);
  const [first, second] = server().messages;
  if (!first || !second) {
    throw new Error("the room was seeded with too few messages");
  }
  remember("targetId", first.id);
  remember("secondId", second.id);
  await openMenuOn(messageElement(first.id));
});

step("the visitor opens the menu on a different message", async () => {
  await openMenuOn(messageElement(recall<string>("secondId")));
});

step("only the second message has an open menu", () => {
  const hosts = activePage().document.querySelectorAll(
    '[data-role="family-chat-message-actions"]',
  );
  expect(hosts.length === 1, `the room rendered ${hosts.length} menu hosts`);
  expect(!hidden(menuHost()), "the second message has no open menu");
  expect(
    menuHost().dataset["messageId"] === recall<string>("secondId"),
    "the menu is still open for the first message",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A committed message offers both actions
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Copying a formatted message copies what was typed
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Copying a message with a diagram copies the typed Markdown
step("the visitor opens the action menu on that message", async () => {
  await openMenuOn(requireTarget());
});

step("the menu offers exactly {string} and {string}", (first, second) => {
  const labels = menuButtons().map((item) => item.textContent);
  expect(
    labels.length === MENU_CHOICES &&
      labels[0] === first &&
      labels[1] === second,
    `the menu offers ${JSON.stringify(labels)}`,
  );
});
