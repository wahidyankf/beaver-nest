import { expect } from "@playwright/test";
import type { Browser, Page, Locator } from "@playwright/test";
import { login } from "./authentication";
import { MESSAGE, messageById } from "./family-chat-gestures";
import { ROOM_ROUTE } from "./family-chat";
import { waitForRoomReady } from "./family-chat-resume";
import type { InstanceIdentities } from "./instance-identities";

// Support for family_chat.feature's reply rules -- the action menu, the
// composer reply strip, the quote card, the bounded jump, and the history's
// single tab stop. Each of these scenarios carries its own
// `@integration-exempt` comment naming what only a real browser resolves:
// a hold gesture's own event stream, where DOM focus lands, an element's
// computed accessible name, and real scroll position.
//
// "ruang-keluarga" is one shared fixture room across every project this
// suite runs sequentially, so every body posted here is made unique per run
// -- a later project's assertion must never match an earlier project's
// message.

export {
  MESSAGE,
  messageById,
  openMenuWithKeyboard,
  pressAndHold,
} from "./family-chat-gestures";
export const MENU = "[data-role=family-chat-message-actions]";
export const MENU_ITEM = "[data-role=family-chat-message-action]";
export const QUOTE = "[data-role=family-chat-message-quote]";
export const REPLY_STRIP = "[data-role=family-chat-reply-strip]";

export interface ReplyScenarioState {
  targetId: string;
  secondTargetId: string;
  targetBody: string;
  /**
   * The display name the room actually rendered for the quoted message.
   * The feature writes `"Ayah"`, which is a stand-in for "the original
   * sender": a browser scenario signs in as an isolated synthetic identity,
   * so the name on screen is that identity's, and asserting the literal
   * would be asserting the fixture rather than the room.
   */
  targetSender: string;
  replyId: string;
  replyBody: string;
}

/**
 * One scenario's "that message" / "that reply", shared by the two step files
 * this suite splits across. A module-level object rather than exported
 * bindings: `import`ed bindings are read-only views, so a second file could
 * read this state but never advance it.
 */
export const scenario: ReplyScenarioState = {
  replyBody: "",
  replyId: "",
  secondTargetId: "",
  targetBody: "",
  targetId: "",
  targetSender: "",
};

// The range of the random part of a unique body.
const UNIQUE_SUFFIX_RANGE = 1e6;

export function uniqueBody(prefix: string): string {
  return `${prefix} ${Date.now()}-${Math.floor(Math.random() * UNIQUE_SUFFIX_RANGE)}`;
}

/**
 * Posts one message straight through the GraphQL mutation under this page's
 * own session and returns the committed server ID, which is what every
 * reply-target and quote assertion is keyed on.
 *
 * @param {Page} page - The page of the posting member.
 * @param {string} body - The message body.
 * @param {string | null} [replyToMessageId] - The message this one replies to, or null.
 * @returns {Promise<string>} The committed server id of the message.
 */
export async function postMessage(
  page: Page,
  body: string,
  replyToMessageId: string | null = null,
): Promise<string> {
  return page.evaluate(
    async (
      input: Readonly<{ body: string; replyToMessageId: string | null }>,
    ) => {
      const csrfToken =
        document.querySelector<HTMLMetaElement>("meta[name='csrf-token']")
          ?.content ?? "";
      const mutation = `
      mutation SendFamilyChatMessage($roomSlug: String!, $clientMessageId: ID!, $body: String!, $replyToMessageId: ID) {
        sendFamilyChatMessage(roomSlug: $roomSlug, clientMessageId: $clientMessageId, body: $body, replyToMessageId: $replyToMessageId) { id }
      }
    `;
      const response = await fetch("/api/graphql", {
        body: JSON.stringify({
          query: mutation,
          variables: {
            body: input.body,
            clientMessageId: crypto.randomUUID(),
            replyToMessageId: input.replyToMessageId,
            roomSlug: "ruang-keluarga",
          },
        }),
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": csrfToken,
        },
        method: "POST",
      });
      const payload: unknown = await response.json();
      let id: unknown = payload;
      for (const key of ["data", "sendFamilyChatMessage", "id"]) {
        id =
          typeof id === "object" && id !== null
            ? Reflect.get(id, key)
            : undefined;
      }
      if (typeof id !== "string" || id === "") {
        throw new Error(`send failed: ${JSON.stringify(payload)}`);
      }
      return id;
    },
    { body, replyToMessageId },
  );
}

/**
 * Runs `work` as a second, genuinely separate member -- own context, own
 * session -- and always closes the context it created.
 *
 * @param {Browser} browser - The browser to open the second member's context in.
 * @param {Readonly<InstanceIdentities>} identity - The instance's seeded identities.
 * @param {(page: Page) => Promise<T>,} work - What the second member does.
 * @returns {Promise<T>} What `work` returns.
 */
export async function asAnotherMember<T>(
  browser: Browser,
  identity: InstanceIdentities,
  work: (page: Page) => Promise<T>,
): Promise<T> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await login(page, identity.child);
    await page.goto(ROOM_ROUTE);
    await waitForRoomReady(page);
    return await work(page);
  } finally {
    await context.close();
  }
}

/**
 * Waits for the message to reach the rendered window, however it arrives.
 *
 * @param {Page} page - The page showing the room.
 * @param {string} messageId - The id of the message.
 */
export async function waitForMessage(
  page: Page,
  messageId: string,
): Promise<void> {
  await expect(messageById(page, messageId)).toBeVisible({ timeout: 15_000 });
}

export function openMenuItems(page: Page): Locator {
  return page.locator(`${MENU}:not([hidden]) ${MENU_ITEM}`);
}

export async function expectMenuOpenFor(
  page: Page,
  messageId: string,
): Promise<void> {
  const menu = page.locator(MENU);
  await expect(menu).not.toHaveAttribute("hidden", /.*/u);
  await expect(menu).toHaveAttribute("data-message-id", messageId);
}

/**
 * Which element the browser's own accessibility tree says has focus.
 *
 * @param {Page} page - The page showing the room.
 * @returns {Promise<string>} The focused element's role, data role or tag name, or "none".
 */
export async function focusedRole(page: Page): Promise<string> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!active) {
      return "none";
    }
    const role = active.getAttribute("role");
    const dataRole =
      active instanceof HTMLElement || active instanceof SVGElement
        ? active.dataset["role"]
        : undefined;
    return role ?? dataRole ?? active.tagName.toLowerCase();
  });
}

export async function focusedMessageId(page: Page): Promise<string | null> {
  return page.evaluate((selector) => {
    const active = document.activeElement;
    const message = active?.closest<HTMLElement>(selector);
    return message?.dataset["messageId"] ?? null;
  }, MESSAGE);
}

/**
 * How many rendered messages the browser would stop on while tabbing.
 *
 * @param {Page} page - The page showing the room.
 * @returns {Promise<number>} How many messages are tab stops.
 */
export async function tabbableMessageCount(page: Page): Promise<number> {
  return page.evaluate(
    (selector) =>
      [...document.querySelectorAll<HTMLElement>(selector)].filter(
        (item) => item.tabIndex === 0,
      ).length,
    MESSAGE,
  );
}

export async function liveRegionText(page: Page): Promise<string> {
  return (
    (await page
      .locator('[data-role="family-chat-live-region"]')
      .textContent()) ?? ""
  );
}

/**
 * Posts `count` messages one after another. Sequential on purpose: the
 * resulting order is what "two pages above the loaded window" means, and
 * `Promise.all` would commit them in whatever order the server happened to
 * interleave.
 *
 * @param {Page} page - The page of the posting member.
 * @param {number} count - How many messages to post.
 * @param {string} prefix - The start of each body.
 */
export async function postFiller(
  page: Page,
  count: number,
  prefix: string,
): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- see this function's own comment.
    await postMessage(page, uniqueBody(`${prefix} ${index}`));
  }
}

// How many older pages `loadOlderUntilRendered` requests at most by default.
const DEFAULT_OLDER_PAGES = 8;

// Whether the control becomes enabled; a control that stays disabled means nothing older remains.
async function settlesEnabled(control: Locator): Promise<boolean> {
  try {
    await expect(control).toBeEnabled({ timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Walks back through older pages the way a reader would, until `messageId`
 * is rendered. Bounded so a genuinely absent message fails the scenario
 * rather than hanging it.
 *
 * @param {Page} page - The page showing the room.
 * @param {string} messageId - The id of the message to reach.
 * @param {unknown} [maxPages] - How many older pages to request at most.
 */
export async function loadOlderUntilRendered(
  page: Page,
  messageId: string,
  maxPages = DEFAULT_OLDER_PAGES,
): Promise<void> {
  const loadOlder = page.locator('[data-role="family-chat-load-older"]');
  for (let page_index = 0; page_index < maxPages; page_index += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each page must be rendered before the next request is decided.
    if ((await messageById(page, messageId).count()) > 0) {
      return;
    }
    // The room disables this control twice over: while a page is in flight,
    // and permanently once nothing older remains. Settling first is what
    // tells them apart -- a page still loading becomes enabled again, an
    // exhausted history does not -- and without it the loop clicks straight
    // into the previous page's own disabled window and reports that as a
    // paging failure.
    // oxlint-disable-next-line eslint/no-await-in-loop -- the control's settled state after the previous page is what decides this.
    if (!(await settlesEnabled(loadOlder))) {
      break;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- the newly prepended page moves this control; a stale position is what the bubbles intercept.
    await loadOlder.scrollIntoViewIfNeeded();
    // oxlint-disable-next-line eslint/no-await-in-loop -- one page per iteration is the behaviour under test.
    const before = await page.locator(MESSAGE).count();
    // oxlint-disable-next-line eslint/no-await-in-loop -- same.
    await loadOlder.click({ timeout: 10_000 });
    // oxlint-disable-next-line eslint/no-await-in-loop -- awaiting the page that was just requested, not a batch.
    await expect
      .poll(async () => page.locator(MESSAGE).count(), { timeout: 10_000 })
      .toBeGreaterThan(before);
  }
  await expect(messageById(page, messageId)).toHaveCount(1);
}

/**
 * Whether any open menu item is marked unavailable.
 *
 * @param {Page} page - The page showing the room.
 * @returns {Promise<boolean>} Whether an open menu item is marked unavailable.
 */
export async function anyMenuItemDisabled(page: Page): Promise<boolean> {
  return page.evaluate(
    (selector) =>
      [...document.querySelectorAll(selector)].some(
        (item) => item.getAttribute("aria-disabled") === "true",
      ),
    `${MENU}:not([hidden]) ${MENU_ITEM}`,
  );
}

/**
 * Every rendered message's server key, in document order.
 *
 * @param {Page} page - The page showing the room.
 * @returns {Promise<string[]>} The server keys of the rendered messages, in document order.
 */
export async function renderedMessageIds(page: Page): Promise<string[]> {
  return page.evaluate(
    (selector) =>
      [...document.querySelectorAll<HTMLElement>(selector)].map(
        (item) => item.dataset["messageId"] ?? "",
      ),
    MESSAGE,
  );
}
