import { asDouble, must } from "../support/boundary";
import { recall, recallOr, remember } from "./support/scenario_memory";
import {
  assertHintTakesNoRow,
  CODEX_TEMPLATE,
  hintAsSeen,
  hintEnvironment,
} from "./support/send_hint";
import {
  check,
  click,
  currentPage,
  press,
  step,
} from "./codex_composer_support";
import {
  assertBusyBoxIsReadOnly,
  keyOf,
  requireMessage,
} from "./codex_composer_support_2";

step("the visitor connects a touch pointer", () => {
  remember("codexCoarse", true);
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A confirmed composition never sends in the Codex message box
step("the Codex message box has keyboard focus", () => {
  requireMessage();
});

// A browser moves focus to the button a pointer presses, unless the press's default is cancelled. The page's own
// listeners run first, so the model reads whether the press was cancelled before it moves focus.
step("the visitor presses Send with a pointer", () => {
  const built = currentPage();
  const send = must(
    built.document.querySelector<HTMLElement>(".send-button"),
    "send",
  );
  for (const type of ["pointerdown", "mousedown"]) {
    const keyPress = new built.window.Event(type, {
      bubbles: true,
      cancelable: true,
    });
    send.dispatchEvent(asDouble<Event>(keyPress));
    if (!keyPress.defaultPrevented) {
      send.focus();
    }
  }
  send.click();
});

step("the Codex message box holds {string}", (text) => {
  // The visitor types into the box, so it holds keyboard focus; a key press then reaches it.
  remember("codexDraft", text);
  const built = currentPage();
  built.textarea.value = text;
  built.textarea.focus();
});

step("Codex is {string}", (state) => {
  assertBusyBoxIsReadOnly();
  currentPage().textarea.readOnly = state === "replying";
});

step("Codex finishes the reply", () => {
  assertBusyBoxIsReadOnly();
  const built = currentPage();
  // The reply patch: the server clears the box it sent from. The hook puts back only the text typed after the send.
  built.hook?.beforeUpdate();
  built.textarea.value = "";
  built.hook?.updated();
  built.textarea.readOnly = false;
});

// Text typed after the send, before the reply's patch clears the box. The box takes keys only while it is not read-only.
step(
  "the visitor types {string} in the Codex message box before the reply lands",
  (text) => {
    const built = currentPage();
    check(
      !built.textarea.readOnly,
      "the Codex message box is read-only, so it takes no text",
    );
    built.textarea.value += text;
  },
);

step("the Codex message box keeps {string}", (text) => {
  check(
    currentPage().textarea.value === text,
    `the Codex message box holds ${JSON.stringify(currentPage().textarea.value)}, not ${JSON.stringify(text)}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Keyboard focus stays in the Codex message box after a reply
step("keyboard focus is in the Codex message box", () => {
  const built = currentPage();
  check(
    built.document.activeElement === built.textarea,
    "keyboard focus is not in the Codex message box",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Enter and Shift+Enter follow the visitor's pointer, not the screen size
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A filled draft is sent once, and a blank, whitespace or busy draft is never sent
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor cannot send an empty message
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor cannot overlap Codex turns
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor sends a message with Shift+Enter
step("the visitor presses {string} in the Codex message box", (name) => {
  press(keyOf(name).key, { shiftKey: keyOf(name).shiftKey });
});

step(
  "the visitor confirms a composition with {string} in the Codex message box",
  (name) => {
    press(keyOf(name).key, {
      isComposing: true,
      shiftKey: keyOf(name).shiftKey,
    });
  },
);

step("the message box shows {string}", (shown) => {
  const { value } = currentPage().textarea;
  if (shown === "an empty box") {
    check(value === "", `the box holds ${JSON.stringify(value)}`);
    return;
  }
  if (shown === "a new line after its draft") {
    // The expected text is the draft the visitor typed in this scenario, not a fixed word.
    const draft = recall<string>("codexDraft");
    check(value === `${draft}\n`, `the box holds ${JSON.stringify(value)}`);
    return;
  }
  throw new Error(`unknown box state ${shown}`);
});

step("nothing is sent to Codex", () => {
  check(
    currentPage().submits === 0,
    `${currentPage().submits} sends reached the form`,
  );
});

step("Codex receives {int} message sends", (count) => {
  check(
    currentPage().submits === Number(count),
    `Codex received ${currentPage().submits} sends, not ${count}`,
  );
});

step("the send shortcut hint reads {string}", (text) => {
  // The wording the visitor sees: the production template's spans, shown or hidden by the shipped stylesheet for the
  // visitor's pointer. The pointer comes from the scenario's last pointer step.
  const shown = hintAsSeen(
    CODEX_TEMPLATE,
    hintEnvironment(
      recallOr<{ viewport: { width: number; height: number } } | null>(
        "codexLaidOut",
        null,
      ),
      recallOr("codexCoarse", false),
    ),
  );
  check(
    shown.length === 1 && shown[0] === text,
    `the hint a visitor sees is ${JSON.stringify(shown)}, not ${JSON.stringify([text])}`,
  );
});

step("the send shortcut hint takes no row", () => {
  const env = hintEnvironment(
    recallOr<{ viewport: { width: number; height: number } } | null>(
      "codexLaidOut",
      null,
    ),
    recallOr("codexCoarse", false),
  );
  assertHintTakesNoRow(".composer-hint", env);
});

// --- Clear chat ----------------------------------------------------------------------------

step("the Codex conversation holds {string}", (text) => {
  const conversation =
    currentPage().document.querySelector("#chat-conversation");
  if (!conversation) {
    throw new Error("no conversation");
  }
  conversation.innerHTML = `<p data-role="user-message">${text}</p>`;
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Clear chat asks for confirmation before it deletes the conversation
step("the visitor chooses Clear chat", () => {
  click("[data-role='clear-chat']");
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Cancel, Escape and tabbing away keep the conversation
step("the visitor has chosen Clear chat", () => {
  click("[data-role='clear-chat']");
});

step("the visitor chooses Cancel", () => {
  click("[data-role='clear-chat-cancel']");
});
