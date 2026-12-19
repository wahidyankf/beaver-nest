import { MESSAGE_PAGE_SIZE } from "../../js/family_chat/page_source.js";
import {
  activePage,
  announcement,
  clickOn,
  committedFor,
  isInView,
  isRendered,
  messageRows,
  offsetInHistory,
  openRoomPage,
  post,
  requireRow,
  rowFor,
  scrollHistoryTo,
  server,
  settle,
  waitFor,
} from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import {
  ayah,
  clientMessageId,
  assertThat,
  step,
} from "./family_chat_steps_base.steps";
import { postFromAyah } from "./family_chat_unread.steps";

/** How many messages past a page the history runs, so there is older history to load. */
const PAST_A_PAGE = 30;

step(
  "a visitor opens {string} scrolled to a known older message",
  async (pathname) => {
    // More than the first page holds, so there is older history to load.
    postFromAyah(MESSAGE_PAGE_SIZE + PAST_A_PAGE, "History");
    const page = await openRoomPage({ pathname });
    scrollHistoryTo(page, 0);
    await settle();
    const [known] = messageRows(page);
    if (!known || !isInView(known)) {
      throw new Error("no older message is in view");
    }
    assertThat(
      !isInView(requireRow(server().newest()?.id ?? "")),
      "the newest message is still in view",
    );
    remember("knownRow", known);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Sending brings the visitor to their own message
step("the visitor's own message is in view", async () => {
  const id = clientMessageId();
  await waitFor(() => committedFor(id) !== undefined, "the message to commit");
  await settle();
  const row = rowFor(committedFor(id)?.id ?? "") ?? rowFor(id);
  assertThat(
    row !== null && isInView(row),
    "the visitor's own message is not in view",
  );
});

// --- Rule: Scroll anchor and live-region announcements --------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Loading older history preserves the visitor's scroll anchor
step("the visitor loads an older history page", async () => {
  const page = activePage();
  const known = recall<HTMLElement>("knownRow");
  remember("knownOffset", offsetInHistory(known));
  const before = messageRows(page).length;
  await clickOn(page.elements.loadOlder);
  await waitFor(
    () => messageRows(page).length > before,
    "older messages to load",
  );
  await settle();
});

step(
  "the previously visible message remains at the same visual position",
  () => {
    const known = recall<HTMLElement>("knownRow");
    assertThat(
      known.isConnected,
      "the message the visitor was reading was replaced",
    );
    const drift = Math.abs(
      offsetInHistory(known) - recall<number>("knownOffset"),
    );
    assertThat(
      drift <= 1,
      `the message the visitor was reading moved ${drift} px`,
    );
  },
);

step(
  "another member's message arrives away from the bottom of the scroll position",
  async () => {
    const page = activePage();
    scrollHistoryTo(page, 0);
    await settle();
    remember("scrollTopBefore", page.elements.history.scrollTop);
    remember(
      "arrival",
      post({ body: "Sudah di jalan pulang", sender: ayah() }),
    );
    await settle();
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A new message is announced to assistive technology without moving focus from the composer
step("a live-region announcement names the new message", async () => {
  const arrival = recall<{ body: string }>("arrival");
  await waitFor(
    () =>
      announcement().includes(arrival.body) && announcement().includes("Ayah"),
    "the arrival to be announced",
  );
});

step("focus remains in the composer", () => {
  const page = activePage();
  assertThat(
    page.document.activeElement === page.elements.input,
    "focus moved away from the message input",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A new message away from the bottom shows "New messages below" instead of scrolling
step("{string} is shown instead of auto-scrolling", (label) => {
  const page = activePage();
  const button = page.elements.newMessages;
  assertThat(
    isRendered(button) && button.textContent.trim() === label,
    `the room shows ${JSON.stringify(button.textContent.trim())}`,
  );
  assertThat(
    page.elements.history.scrollTop === recall<number>("scrollTopBefore"),
    "the history scrolled on its own",
  );
  const arrival = recall<{ id: string }>("arrival");
  const row = rowFor(arrival.id);
  assertThat(
    row === null || !isInView(row),
    "the arrival was scrolled into view",
  );
});
