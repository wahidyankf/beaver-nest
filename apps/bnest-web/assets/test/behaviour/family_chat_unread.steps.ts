import {
  MESSAGE_PAGE_SIZE,
  CONTEXT_PAGE_SIZE,
} from "../../js/family_chat/page_source.js";
import {
  activePage,
  clickOn,
  closePage,
  device,
  isInView,
  isRendered,
  messageRows,
  offsetInHistory,
  openRoomPage,
  post,
  ROOM_SLUG,
  rowFor,
  scrollHistoryTo,
  server,
  settle,
  visitor,
} from "./support/browser_room";
import type { Page, Member } from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import { asDom } from "../support/boundary";
import {
  ayah,
  ensureConversation,
  assertThat,
  step,
} from "./family_chat_steps_base.steps";

/** More scroll passes than any conversation here needs to reach its newest message. */
const READ_PASSES_MAX = 20;
/** How many messages past a page a backlog runs, so it takes more than one page to load. */
const PAST_A_PAGE = 10;
/** Enough earlier messages for a conversation to have a history above the newest one. */
const SHORT_CONVERSATION = 5;
/** How far into the view the unread marker may sit and still be seen first. */
const MARKER_OFFSET_MAX_PX = 100;
/** How many earlier messages the room loads above the unread marker. */
const ROWS_ABOVE_MARKER = 20;

// --- Rule: Resuming at the last read position -------------------------------------

const READ_KEY_PREFIX = "bnest.family-chat.last-read";

function storedReadPosition(member: Member = visitor()): string | null {
  return (
    device().readStorage.get(`${READ_KEY_PREFIX}.${member.id}.${ROOM_SLUG}`) ??
    null
  );
}

/**
 * Reads to the end of the conversation the way a member does: scrolling.
 * @param {Page} page - The page to scroll.
 */
export async function readDownToNewest(page: Page): Promise<void> {
  for (let pass = 0; pass < READ_PASSES_MAX; pass += 1) {
    scrollHistoryTo(page, Number.MAX_SAFE_INTEGER);
    // oxlint-disable-next-line eslint/no-await-in-loop -- each step settles before the next one starts, so the page state is read in order
    await settle(page);
    const rows = messageRows(page);
    if (
      storedReadPosition(page.member) === server().newest()?.id &&
      rows.at(-1)?.dataset["messageId"] === server().newest()?.id
    ) {
      return;
    }
  }
  throw new Error("reading down never reached the newest message");
}

export async function readUpToNewest(): Promise<void> {
  const page = await openRoomPage();
  await readDownToNewest(page);
  remember("readUpTo", storedReadPosition());
  await closePage(page);
}

function divider(page: Page = activePage()): HTMLElement | null {
  return page.elements.list.querySelector<HTMLElement>(
    '[data-role="family-chat-unread-divider"]',
  );
}

export function postFromAyah(count: number, label: string): string {
  let first = "";
  for (let index = 1; index <= count; index += 1) {
    const message = post({ body: `${label} ${index}`, sender: ayah() });
    if (index === 1) {
      first = message.id;
    }
  }
  return first;
}

step(
  "the family chat holds more earlier messages than one context page",
  () => {
    postFromAyah(CONTEXT_PAGE_SIZE + PAST_A_PAGE, "Earlier message");
  },
);

// @scenario specs/apps/bnest/web-fe/behaviours/family_chat.feature: A returning member lands on the first unread message with an unread marker
// @scenario specs/apps/bnest/web-fe/behaviours/family_chat.feature: Earlier messages are shown above the unread marker and older history can be loaded
// @scenario specs/apps/bnest/web-fe/behaviours/family_chat.feature: Reading down to the newest message moves the resume point
step("the visitor has read the family chat up to a known message", async () => {
  ensureConversation(SHORT_CONVERSATION);
  await readUpToNewest();
});

step("{int} newer messages arrived while the visitor was away", (count) => {
  remember("firstUnread", postFromAyah(Number(count), "While away"));
});

// @scenario specs/apps/bnest/web-fe/behaviours/family_chat.feature: More unread messages than one page still offer a way back to the newest
step("the first unread message is the first message in view", () => {
  const marker = divider();
  assertThat(marker !== null, "the room shows no unread marker");
  const first = asDom<HTMLElement | null>(marker?.nextElementSibling);
  assertThat(
    first?.dataset["messageId"] === recall<string>("firstUnread"),
    `the first message after the marker is ${String(first?.dataset["messageId"])}`,
  );
  assertThat(
    first !== null && isInView(first),
    "the first unread message is not in view",
  );
  // The marker sits at the top of the view, unless the unread messages are
  // too few to scroll that far -- then the room rests at the bottom.
  const { history } = activePage().elements;
  const atBottom =
    history.scrollHeight - history.scrollTop - history.clientHeight <= 1;
  const markerOffset = offsetInHistory(asDom<HTMLElement>(marker));
  assertThat(
    markerOffset >= 0 && (markerOffset <= MARKER_OFFSET_MAX_PX || atBottom),
    `the marker sits ${markerOffset} px into the view`,
  );
});

step("an unread marker separates the read messages from the new ones", () => {
  const marker = divider();
  if (!marker) {
    throw new Error("the room shows no unread marker");
  }
  const before = asDom<HTMLElement | null>(marker.previousElementSibling);
  const after = asDom<HTMLElement | null>(marker.nextElementSibling);
  assertThat(
    before?.dataset["messageId"] === recall<string>("readUpTo"),
    `the marker follows ${String(before?.dataset["messageId"])}`,
  );
  assertThat(
    after?.dataset["messageId"] === recall<string>("firstUnread"),
    `the marker precedes ${String(after?.dataset["messageId"])}`,
  );
});

function rowsAboveMarker(): number {
  const marker = divider();
  if (!marker) {
    throw new Error("the room shows no unread marker");
  }
  let count = 0;
  for (
    let node = marker.previousElementSibling;
    node;
    node = node.previousElementSibling
  ) {
    count += 1;
  }
  return count;
}

step(
  "one bounded page of earlier messages is loaded above the unread marker",
  () => {
    const above = rowsAboveMarker();
    // The bound itself, as a number: compared with the module's own constant
    // it would follow any change to it.
    assertThat(
      above === ROWS_ABOVE_MARKER,
      `${above} earlier messages are loaded above the marker`,
    );
  },
);

step("older history can still be loaded on request", async () => {
  const page = activePage();
  const before = rowsAboveMarker();
  assertThat(
    !page.elements.loadOlder.disabled && isRendered(page.elements.loadOlder),
    "the room offers no way to load older history",
  );
  await clickOn(page.elements.loadOlder);
  await settle();
  assertThat(rowsAboveMarker() > before, "loading older history added nothing");
});

step("the visitor has read every message in the family chat", async () => {
  ensureConversation(SHORT_CONVERSATION);
  await readUpToNewest();
});

step("the newest message is in view", async () => {
  await settle();
  const newest = server().newest();
  if (!newest) {
    throw new Error("the room holds no messages");
  }
  const row = rowFor(newest.id);
  assertThat(row !== null, "the newest message is not rendered");
  assertThat(
    row !== null && isInView(row),
    "the newest message is not in view",
  );
});

step("no unread marker is shown", () => {
  assertThat(divider() === null, "the room shows an unread marker");
});

step("the visitor has never opened the family chat on this device", () => {
  ensureConversation(SHORT_CONVERSATION);
  assertThat(
    storedReadPosition() === null,
    "this device already has a read position",
  );
});

step("the visitor scrolls down to the newest message", async () => {
  await readDownToNewest(activePage());
});

step(
  "the visitor left more unread messages behind than one page holds",
  async () => {
    ensureConversation(SHORT_CONVERSATION);
    await readUpToNewest();
    remember(
      "firstUnread",
      postFromAyah(MESSAGE_PAGE_SIZE + PAST_A_PAGE, "Unread backlog"),
    );
  },
);

step("{string} offers a way back to the newest message", (label) => {
  const button = activePage().elements.newMessages;
  assertThat(
    isRendered(button) && button.textContent.trim() === label,
    `the room shows ${JSON.stringify(button.textContent.trim())} hidden=${String(button.hidden)}`,
  );
  assertThat(
    rowFor(server().newest()?.id ?? "") === null,
    "the newest message was already loaded",
  );
});

step("the visitor jumps to the newest message", async () => {
  await clickOn(activePage().elements.newMessages);
  await settle();
});
