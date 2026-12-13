// Step bindings for the reply scenarios of
// specs/apps/bnest/app-fe/behaviours/family_chat.feature -- the `Message
// actions`, `Composing a reply`, `Reading a reply`, and `Keyboard reach of
// the message history` rules, plus the offline-queue and cross-revision
// rollback scenarios that carry a reply.
//
// Same room as `family_chat.steps.ts` (`support/browser_room.ts`): the
// production room booted from the shipped template, driven by the member's
// own pointer and keys.
import { asDom } from "../support/boundary";
import {
  activePage,
  announcement,
  clickOn,
  committedFor,
  computedStyleOf,
  device,
  hidden,
  isInView,
  isRendered,
  pressKey,
  rowFor,
  settle,
  typeText,
  visibleRemediation,
  waitFor,
  watchPendingRows,
} from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import {
  JUMP_REFUSED_REMEDIATION,
  type Seed,
  expect,
  historyQueries,
  menuHost,
  messageElement,
  open,
  quoteIn,
  requireTarget,
  step,
  targetId,
} from "./family_chat_reply.part1.steps";
import {
  ORIGINAL,
  openWithDistantReply,
} from "./family_chat_reply.part3.steps";

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The original is already on screen
step("a reply and the message it quotes are both loaded", async () => {
  await openWithDistantReply(10, "Jump");
  expect(rowFor(targetId()) !== null, "the quoted message is not loaded");
});

step(
  "a reply quotes a message two older pages above the loaded window",
  async () => {
    await openWithDistantReply(110, "Distance");
    // The premise, asserted rather than assumed.
    expect(
      rowFor(targetId()) === null,
      "the quoted message was inside the loaded window",
    );
    remember("queriesBeforeJump", historyQueries());
  },
);

step(
  "a reply quotes a message more than five older pages above the loaded window",
  async () => {
    await openWithDistantReply(320, "Unreachable");
    remember("queriesBeforeJump", historyQueries());
  },
);

step("the visitor activates the quote", async () => {
  await clickOn(quoteIn(messageElement(recall<string>("replyId"))));
  await settle();
});

async function expectScrolledTo(id: string): Promise<void> {
  await waitFor(
    () => activePage().scrolledTo.includes(id),
    "the history to scroll to the quoted message",
  );
  expect(isInView(messageElement(id)), "the quoted message is not in view");
}

step("the history scrolls to the original message", async () => {
  await expectScrolledTo(targetId());
});

step("that message is highlighted", async () => {
  await waitFor(
    () => requireTarget().dataset["jumpHighlight"] !== undefined,
    "the quoted message to be highlighted",
  );
});

step("keyboard focus moves to it", async () => {
  await waitFor(
    () => activePage().document.activeElement === requireTarget(),
    "keyboard focus to move to the quoted message",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The original is above the loaded window
step("older pages are loaded until the original is present", async () => {
  await waitFor(
    () => rowFor(targetId()) !== null,
    "the quoted message to be paged in",
  );
});

step("the history scrolls to it", async () => {
  await expectScrolledTo(targetId());
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The original is beyond the jump bound
step("no more than five older pages are requested", async () => {
  await settle();
  const requested = historyQueries() - recall<number>("queriesBeforeJump");
  expect(requested <= 5, `the jump requested ${requested} older pages`);
  expect(requested > 0, "the jump requested no older page at all");
});

step(
  "the room states that the message is too far back to jump to",
  async () => {
    await waitFor(
      () => announcement() === JUMP_REFUSED_REMEDIATION,
      "the refused-jump announcement",
    );
    // "States" has to reach a reader who is looking at the screen too.
    await waitFor(
      () => visibleRemediation() === JUMP_REFUSED_REMEDIATION,
      "the refused-jump remediation a sighted reader can see",
    );
  },
);

step("the visitor's system requests reduced motion", () => {
  // The device's media preference: every page this device opens from now
  // on resolves `prefers-reduced-motion: reduce` against the shipped CSS.
  device().reducedMotion = true;
});

step("the visitor jumps to a quoted message", async () => {
  await openWithDistantReply(5, "Reduced motion");
  await clickOn(quoteIn(messageElement(recall<string>("replyId"))));
  await expectScrolledTo(targetId());
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Highlighting respects reduced motion
step("the message is marked without an animated pulse", () => {
  const target = requireTarget();
  expect(
    target.dataset["jumpHighlight"] !== undefined,
    "the quoted message carries no highlight marker",
  );
  const style = computedStyleOf(target);
  expect(
    style.outlineStyle !== "none" && style.outlineStyle !== "",
    "the highlight shows no mark at all",
  );
  expect(
    style.animation === "none" || style.animation === "",
    `the highlight still animates: ${style.animation}`,
  );
  expect(
    !style.animation.includes("family-chat-jump-pulse"),
    "the highlight pulses under reduced motion",
  );
});

// --- Rule: Keyboard reach of the message history --------------------------
/** Every element focus visited in a keyboard journey, in order. */
function recordFocus(trail: HTMLElement[]): void {
  const active = asDom<HTMLElement | null>(activePage().document.activeElement);
  if (active) trail.push(active);
}

async function pressAndRecord(
  trail: HTMLElement[],
  key: string,
  options: { shiftKey?: boolean } = {},
): Promise<void> {
  await pressKey(key, options);
  recordFocus(trail);
}

step("a visitor opens {string} using only a keyboard", async () => {
  await open([{ body: ORIGINAL }]);
});

/** Presses `key` until `done` holds or `limit` presses have gone, one press at a time. */
async function pressUntil(
  trail: HTMLElement[],
  key: string,
  limit: number,
  done: () => boolean,
): Promise<void> {
  for (let press = 0; press < limit && !done(); press += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each key press must land before the next one is read, because focus moves with every press
    await pressAndRecord(trail, key);
  }
}

step(
  "the visitor moves focus into the history, selects a message, opens the menu, chooses {string}, types, and sends",
  async (label) => {
    const page = activePage();
    const trail: HTMLElement[] = [];
    remember("focusTrail", trail);
    const isMessage = (): boolean =>
      asDom<HTMLElement | null>(page.document.activeElement)?.dataset?.[
        "role"
      ] === "family-chat-message";
    await pressUntil(trail, "Tab", 20, isMessage);
    expect(isMessage(), "Tab never reached the history");
    await pressUntil(
      trail,
      "ArrowUp",
      5,
      () => page.document.activeElement === requireTarget(),
    );
    expect(
      page.document.activeElement === requireTarget(),
      "the arrows never reached the message",
    );
    await pressAndRecord(trail, "Enter");
    await pressUntil(
      trail,
      "Tab",
      5,
      () => page.document.activeElement?.textContent === label,
    );
    expect(
      page.document.activeElement?.textContent === label,
      `keyboard focus never reached ${JSON.stringify(label)}`,
    );
    await pressAndRecord(trail, "Enter");
    typeText("Oke, aku siap");
    const queued = watchPendingRows(page);
    // A keyboard visitor has a fine pointer, so Enter sends and Shift+Enter starts a new line (ADR 005, decision 1).
    await pressAndRecord(trail, "Enter");
    await waitFor(() => queued.length > 0, "Enter to send the reply");
    remember("clientMessageId", queued[0]);
    await waitFor(
      () => committedFor(queued[0] ?? "") !== undefined,
      "the reply to commit",
    );
    await settle();
    recordFocus(trail);
  },
);

step("the sent message renders a quote of the selected message", async () => {
  const committed = committedFor(recall<string>("clientMessageId"));
  if (!committed) throw new Error("nothing was committed");
  await waitFor(
    () => rowFor(committed.id) !== null,
    "the sent message to reconcile",
  );
  const quote = quoteIn(messageElement(committed.id));
  expect(
    quote.dataset["targetMessageId"] === targetId(),
    `the sent message quotes ${String(quote.dataset["targetMessageId"])}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The whole journey works from the keyboard alone
step("focus is never left on a control the visitor cannot operate", () => {
  const page = activePage();
  const trail = recall<HTMLElement[]>("focusTrail");
  expect(trail.length > 0, "no keyboard focus was recorded");
  for (const focused of trail.slice(0, -1)) {
    // Each stop was operable when focus was on it; one that has since been
    // removed with its menu is fine, one that was never usable is not.
    expect(
      !asDom<HTMLButtonElement>(focused).disabled,
      `focus landed on a disabled ${focused.dataset["role"] ?? focused.tagName}`,
    );
  }
  const last = asDom<HTMLElement>(trail.at(-1));
  expect(
    last === page.elements.input && page.document.activeElement === last,
    `focus ended on ${String(last.dataset["role"] ?? last.tagName)}`,
  );
  expect(
    isRendered(last) && !page.elements.input.disabled,
    "focus ended on an unusable input",
  );
  expect(hidden(menuHost()), "the menu was left open behind the composer");
});

step("the history holds {int} messages", async (count) => {
  const seed: Seed[] = [];
  for (let index = 0; index < Number(count); index += 1) {
    seed.push({ body: `Message ${index}` });
  }
  await open(seed);
});
