import {
  assertHintTakesNoRow,
  FAMILY_TEMPLATE,
  hintAsSeen,
  hintEnvironment,
} from "./support/send_hint";
import { declarationsFor } from "../support/shipped_css";
import type { Environment } from "../support/shipped_css";
import {
  activePage,
  clickOn,
  openRoomPage,
  pressKey,
  server,
  settle,
  typeText,
  waitFor,
  watchPendingRows,
} from "./support/browser_room";
import type { Page } from "./support/browser_room";
import { recall, recallOr, remember } from "./support/scenario_memory";
import { asDom } from "../support/boundary";
import {
  ensureConversation,
  assertThat,
  step,
} from "./family_chat_steps_base.steps";

/** A conversation long enough to scroll. */
const LONG_CONVERSATION = 30;

// --- Rule: Composer focus and keyboard ---------------------------------------------

step(
  "a visitor opens {string} with focus in the composer",
  async (pathname) => {
    ensureConversation(LONG_CONVERSATION);
    const page = await openRoomPage({ pathname });
    await clickOn(page.elements.input);
    assertThat(
      page.document.activeElement === page.elements.input,
      "the message input did not take focus",
    );
  },
);

/**
 * Counts every time focus leaves the input, or lands on Send.
 * @param {Page} page - The page to watch.
 * @returns {{ inputBlurs: number; sendFocuses: number }} The live counts.
 */
function watchComposerFocus(page: Page): {
  inputBlurs: number;
  sendFocuses: number;
} {
  const counts = { inputBlurs: 0, sendFocuses: 0 };
  page.elements.input.addEventListener("blur", () => {
    counts.inputBlurs += 1;
  });
  page.elements.send.addEventListener("focus", () => {
    counts.sendFocuses += 1;
  });
  return counts;
}

step("the visitor sends {string} through the composer", async (body) => {
  const page = activePage();
  if (page.document.activeElement !== page.elements.input) {
    await clickOn(page.elements.input);
  }
  const counts = watchComposerFocus(page);
  const queued = watchPendingRows(page);
  typeText(body);
  const press = await clickOn(page.elements.send);
  await waitFor(() => queued.length > 0, "the message to be queued");
  remember("clientMessageId", queued[0]);
  remember("sendPress", { ...press, counts });
  await settle();
});

step("the composer still holds keyboard focus", () => {
  const page = activePage();
  assertThat(
    page.document.activeElement === page.elements.input,
    `focus is on ${String(asDom<HTMLElement | null>(page.document.activeElement)?.dataset["role"] ?? page.document.activeElement?.tagName)}`,
  );
});

step(
  "activating the send control never takes focus from the message input",
  () => {
    const press = recall<{
      focusMoved: boolean;
      counts: { inputBlurs: number; sendFocuses: number };
    }>("sendPress");
    assertThat(!press.focusMoved, "pressing Send moved focus");
    assertThat(press.counts.sendFocuses === 0, "the Send button took focus");
    assertThat(press.counts.inputBlurs === 0, "the message input lost focus");
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The composer keeps focus after a message is sent
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Shift+Enter does not send an empty Family Chat draft
step("the composer is empty and ready for the next message", () => {
  const { input, send } = activePage().elements;
  assertThat(
    input.value === "",
    `the input still holds ${JSON.stringify(input.value)}`,
  );
  assertThat(!input.disabled && !send.disabled, "the composer is disabled");
});

// The Enter rule follows the visitor's pointer (ADR 005, decision 1, revised 2026-11-13): on a touch pointer Enter makes
// a new line and Shift+Enter sends; on a fine pointer Enter sends and Shift+Enter makes a new line.
function keyOf(name: string): { key: string; shiftKey: boolean } {
  const shiftKey = name.startsWith("Shift+");
  return { key: shiftKey ? name.slice("Shift+".length) : name, shiftKey };
}

step(
  "the visitor types {string} and presses {string} in the family composer",
  async (body, name) => {
    const queued = watchPendingRows();
    remember("familyQueued", queued);
    remember("familyDraft", body);
    typeText(body);
    const { key, shiftKey } = keyOf(name);
    await pressKey(key, { shiftKey });
    await settle();
  },
);

step("the family room sends {int} messages", (count) => {
  const queued = recall<string[]>("familyQueued");
  assertThat(
    queued.length === Number(count),
    `the room queued ${queued.length} messages, not ${count}`,
  );
});

step("nothing is sent yet", async () => {
  await settle();
  // The watcher started before the press saw every row a send would add. A send shows at once as a row that is not
  // committed yet, so an empty watch means nothing was sent.
  const queued = recall<string[]>("familyQueued");
  assertThat(queued.length === 0, `${queued.length} messages were sent`);
  const attempts = server().sendAttempts.length;
  assertThat(
    attempts === recallOr("familySendAttemptsBefore", 0),
    `${attempts} send attempts reached the server`,
  );
});

step("the family composer shows {string}", (shown) => {
  const { value } = activePage().elements.input;
  if (shown === "an empty box") {
    assertThat(value === "", `the box holds ${JSON.stringify(value)}`);
    return;
  }
  if (shown === "a new line after its draft") {
    // The expected text is the draft the visitor typed in this scenario, not a fixed word.
    const draft = recall<string>("familyDraft");
    assertThat(
      value === `${draft}\n`,
      `the box holds ${JSON.stringify(value)}`,
    );
    return;
  }
  throw new Error(`unknown box state ${shown}`);
});

step("the send shortcut hint reads {string}", (text) => {
  // The wording the visitor sees: the production room template's spans, shown or hidden by the shipped stylesheet.
  const shown = hintAsSeen(
    FAMILY_TEMPLATE,
    hintEnvironment(
      recallOr<{ viewport: { width: number; height: number } } | null>(
        "familyLaidOut",
        null,
      ),
      recallOr("familyCoarse", false),
    ),
  );
  assertThat(
    shown.length === 1 && shown[0] === text,
    `the hint a visitor sees is ${JSON.stringify(shown)}, not ${JSON.stringify([text])}`,
  );
});

step("the send shortcut hint takes no row", () => {
  assertHintTakesNoRow(
    ".family-chat-composer-hint",
    hintEnvironment(
      recallOr<{ viewport: { width: number; height: number } } | null>(
        "familyLaidOut",
        null,
      ),
      recallOr("familyCoarse", false),
    ),
  );
});

// The hint keeps its row when the shipped stylesheet leaves it in the flow and shows it (a fine pointer's hint).
function assertHintTakesARow(selector: string, env: Environment): void {
  const declared = declarationsFor(selector, env);
  assertThat(
    declared["position"] !== "absolute",
    `${selector} is taken out of the flow`,
  );
  assertThat(declared["display"] !== "none", `${selector} is hidden`);
}

step("the send shortcut hint takes a row", () => {
  assertHintTakesARow(
    ".family-chat-composer-hint",
    hintEnvironment(
      recallOr<{ viewport: { width: number; height: number } } | null>(
        "familyLaidOut",
        null,
      ),
      recallOr("familyCoarse", false),
    ),
  );
});

step("the visitor presses Shift+Enter with an empty draft", async () => {
  assertThat(
    activePage().elements.input.value === "",
    "the draft is not empty",
  );
  // Watch from before the press, so "nothing is sent yet" checks the presses of this scenario and not an earlier moment.
  remember("familyQueued", watchPendingRows());
  remember("familySendAttemptsBefore", server().sendAttempts.length);
  await pressKey("Enter", { shiftKey: true });
  await settle();
});

step(
  "the visitor confirms a {word} composition with Enter in the family composer",
  async (composition) => {
    remember("familyQueued", watchPendingRows());
    remember("familySendAttemptsBefore", server().sendAttempts.length);
    if (composition === "standard") {
      // An IME confirms its text with Enter during a composition; the browser inserts no newline for that key.
      await pressKey("Enter", { isComposing: true });
    } else if (composition === "Safari") {
      // Safari reports the same composition Enter with keyCode 229 and isComposing false; the room must not send on it.
      await pressKey("Enter", { keyCode: 229 });
    } else {
      throw new Error(`no composition browser is named ${composition}`);
    }
    await settle();
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Enter with keyCode 229 does not send in Family Chat
step(
  "the visitor confirms a composition with keyCode 229 in the family composer",
  async () => {
    remember("familyQueued", watchPendingRows());
    remember("familySendAttemptsBefore", server().sendAttempts.length);
    // Safari reports its composition Enter with keyCode 229 and isComposing false; the room must not send on it.
    await pressKey("Enter", { keyCode: 229 });
    await settle();
  },
);

step("the visitor holds Enter in the family composer", async () => {
  // A held key sends on its first keydown and repeats after it. Each repeat stops the newline and sends nothing more.
  remember("familyQueued", watchPendingRows());
  await pressKey("Enter");
  await pressKey("Enter", { repeat: true });
  await settle();
});

step("the composer holds the draft {string}", (text) => {
  assertThat(
    activePage().elements.input.value === text,
    `the draft is ${JSON.stringify(activePage().elements.input.value)}`,
  );
});
