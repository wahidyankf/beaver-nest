// Step bindings for the BN-FAM-39 to BN-FAM-45 scenarios of specs/apps/bnest/app-fe/behaviours/family_chat.feature: the
// live join's catch-up, its retries and its timeouts, each driven through the production room on its own page clock.
// The steps that wait for the room let the page clock run in small steps, so the room's retry timers fire as they would
// in a browser.

import { MESSAGE_PAGE_SIZE } from "../../js/family_chat/page_source.js";
import {
  activePage,
  closePage,
  hasActivePage,
  openRoomPage,
  post,
  rowFor,
  server,
  setDeviceOnline,
  settle,
  waitFor,
} from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import {
  assertThat,
  ayah,
  ensureConversation,
  step,
} from "./family_chat_steps_base.steps";
import {
  postFromAyah,
  readDownToNewest,
  readUpToNewest,
} from "./family_chat_unread.steps";

/** The messages a conversation holds before a scenario adds its own. */
const SHORT_CONVERSATION = 5;
/** Messages past one page the unread backlog holds. */
const PAST_A_PAGE = 10;
/** Page-clock time one wait step lets pass: the room's retry delays are around one second, so this is a tenth of one. */
const CLOCK_STEP_MS = 100;
/** Most clock steps a wait takes before it gives up: thirty seconds of room time. */
const CLOCK_STEPS_MAX = 300;
/** Real time one clock step leaves for the room's queued work. */
const TURN_MS = 1;
/** Joins the first attempts are refused before one succeeds, in the retry scenario. */
const REFUSED_JOINS = 2;
/** Control joins a retry sequence needs before its gaps can be compared: the first attempt and two retries. */
const JOINS_IN_RETRY_SEQUENCE = 3;

/**
 * Lets the page clock run until the room shows what the step awaits.
 * @param {() => boolean} predicate - The condition to wait for.
 * @param {string} describe - What is awaited, for the failure message.
 */
async function eventually(
  predicate: () => boolean,
  describe: string,
): Promise<void> {
  for (let turn = 0; turn < CLOCK_STEPS_MAX; turn += 1) {
    if (predicate()) {
      return;
    }
    activePage().clock.advance(CLOCK_STEP_MS);
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn lets the queued work run before the next check, so the turns cannot overlap
    await new Promise((resolve) => {
      setTimeout(resolve, TURN_MS);
    });
  }
  throw new Error(`timed out waiting for ${describe}`);
}

/**
 * Starts opening the room without waiting for it: the open only completes once the live join does.
 * @param {string} pathname - The room's path.
 */
async function openWhileJoining(pathname: string): Promise<void> {
  remember("opening", openRoomPage({ pathname }));
  await waitFor(() => hasActivePage(), "the room page to open");
}

function readyState(): string | undefined {
  return activePage().elements.room?.dataset["connectionState"];
}

function offlineBanner(): HTMLElement | null {
  return activePage().elements.offlineBanner;
}

/**
 * A banner that is missing, hidden, or hidden by the browser's "until-found" mode counts as not shown.
 * @returns {boolean} whether the banner is hidden
 */
function bannerHidden(): boolean {
  return offlineBanner()?.hidden !== false;
}

function messageBox(): { readonly disabled: boolean } | null {
  return activePage().elements.input;
}

/**
 * The ids of the rows the room shows, in order.
 * @returns {string[]} the message ids, top to bottom
 */
function shownIds(): string[] {
  return [
    ...activePage().elements.list.querySelectorAll<HTMLElement>(
      "[data-message-id]",
    ),
  ].map((row) => row.dataset["messageId"] ?? "");
}

// --- BN-FAM-39 to BN-FAM-41: the catch-up after a join ---------------------------------

step("the catch-up after the live join fails", () => {
  server().failQueries(Number.POSITIVE_INFINITY);
});

step("a message is committed while the room is live", () => {
  remember(
    "liveMessage",
    post({ body: "Sent while the room was live", sender: ayah() }),
  );
});

step("the offline banner is shown", async () => {
  await eventually(() => !bannerHidden(), "the offline banner to show");
});

step("the offline banner is hidden", async () => {
  await eventually(() => bannerHidden(), "the offline banner to hide");
});

step("the connection is re-established and the catch-up succeeds", async () => {
  server().failQueries(0);
  const page = activePage();
  setDeviceOnline(page.device, false);
  setDeviceOnline(page.device, true);
  await eventually(() => bannerHidden(), "the offline banner to clear");
});

step(
  "the room shows the message committed while the live subscription was joining",
  async () => {
    const gap = recall<{ id: string }>("gapMessage");
    await eventually(
      () => rowFor(gap.id) !== null,
      "the message committed during the join to be shown",
    );
  },
);

step(
  "the room shows the message committed while the room was live",
  async () => {
    const live = recall<{ id: string }>("liveMessage");
    await eventually(
      () => rowFor(live.id) !== null,
      "the live message to be shown",
    );
  },
);

step(
  "a visitor opens {string} with unread messages past one page while the live subscription is still joining",
  async (pathname: string) => {
    ensureConversation(SHORT_CONVERSATION);
    await readUpToNewest();
    if (hasActivePage()) {
      await closePage(activePage());
    }
    postFromAyah(MESSAGE_PAGE_SIZE + PAST_A_PAGE, "Unread backlog");
    server().sockets.holdJoins();
    await openWhileJoining(pathname);
    await waitFor(
      () => server().sockets.heldJoins() > 0,
      "the room to start its live subscription join",
    );
  },
);

step(
  "the visitor reaches the newest message while the live subscription is still joining",
  async () => {
    await readDownToNewest(activePage());
  },
);

step("the catch-up after the live join is held", () => {
  server().holdQueries();
});

step("the held catch-up is released", () => {
  server().releaseQueries();
});

step(
  "the room shows the message committed while the live subscription was joining before the message committed while the room was live",
  async () => {
    const gap = recall<{ id: string }>("gapMessage");
    const live = recall<{ id: string }>("liveMessage");
    await eventually(
      () => rowFor(gap.id) !== null && rowFor(live.id) !== null,
      "both messages to be shown",
    );
    const ids = shownIds();
    assertThat(
      ids.includes(gap.id) && ids.indexOf(gap.id) < ids.indexOf(live.id),
      `the room shows ${ids.join(", ")}`,
    );
  },
);

// --- BN-FAM-42 and BN-FAM-45: a join that never answers ----------------------------------

step(
  "a visitor opens {string} while the live subscription never settles",
  async (pathname: string) => {
    ensureConversation();
    server().sockets.holdNextDocReplies(1);
    await openWhileJoining(pathname);
    await eventually(
      () => readyState() === "ready",
      "the room to give up on its live subscription",
    );
  },
);

step("the message box accepts input", () => {
  const box = messageBox();
  assertThat(box !== null && !box.disabled, "the message box is disabled");
});

step("the live subscription joins on a later attempt", async () => {
  await eventually(
    () => bannerHidden() && readyState() === "ready",
    "the live subscription to join on a later attempt",
  );
});

step(
  "a visitor opens {string} while the first live join is held past its timeout",
  async (pathname: string) => {
    ensureConversation();
    server().sockets.holdNextDocReplies(1);
    await openWhileJoining(pathname);
    await eventually(
      () => readyState() === "ready",
      "the room to give up on its held live join",
    );
  },
);

step("the held live join finally answers", async () => {
  server().sockets.releaseDocReplies();
  await settle();
});

step("the stale live subscription is cancelled", async () => {
  await eventually(
    () => server().sockets.subscriptionCount() === 1,
    "the stale live subscription to be cancelled",
  );
});

step("the room has one live subscription", () => {
  const open = server().sockets.subscriptionCount();
  assertThat(open === 1, `the server holds ${open} live subscriptions`);
});

// --- BN-FAM-43 and BN-FAM-44: a join that fails -------------------------------------------

step(
  "a visitor opens {string} while the first two live joins fail",
  async (pathname: string) => {
    ensureConversation();
    server().sockets.refuseNextJoins(REFUSED_JOINS);
    await openWhileJoining(pathname);
  },
);

step("each retry waits longer than the one before it", () => {
  const joinedAt = server().sockets.records.flatMap(
    (record) => record.controlJoinAt,
  );
  assertThat(
    joinedAt.length >= JOINS_IN_RETRY_SEQUENCE,
    `only ${joinedAt.length} control joins were sent`,
  );
  const gaps = joinedAt
    .slice(1)
    .map((at, index) => at - (joinedAt[index] ?? 0));
  assertThat(
    gaps.every((gap, index) => index === 0 || gap > (gaps[index - 1] ?? 0)),
    `the gaps between joins were ${gaps.join(", ")} ms`,
  );
});

step(
  "a visitor opens {string} while the first live join fails",
  async (pathname: string) => {
    ensureConversation();
    server().sockets.refuseNextJoins(1);
    await openWhileJoining(pathname);
  },
);

step("a message is committed while the live subscription is down", () => {
  remember(
    "downMessage",
    post({ body: "Sent while the room was down", sender: ayah() }),
  );
});

step(
  "the room shows the message committed while the live subscription was down",
  async () => {
    const down = recall<{ id: string }>("downMessage");
    await eventually(
      () => rowFor(down.id) !== null,
      "the message committed while the room was down to be shown",
    );
  },
);
