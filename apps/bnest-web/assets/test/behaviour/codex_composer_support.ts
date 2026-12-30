import { asDouble } from "../support/boundary";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { Window } from "happy-dom";
import {
  installComposerKeys,
  keepFocusOnSendPress,
} from "../../js/chat_keys.js";
import { ChatComposer } from "../../js/codex_composer_hook.js";
import { installChatControls } from "../../js/chat_controls.js";
import { forgetScenario, recallOr } from "./support/scenario_memory";
import type { StepDefinition, StepHandler } from "./family_chat.steps";

// oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
const here = path.dirname(fileURLToPath(import.meta.url));

const APP_ROOT = path.resolve(here, "../../..");

export const CHAT_TEMPLATE = path.resolve(
  APP_ROOT,
  "lib/bnest_app_web/live/chat_live.ex",
);

export const TOUCH_TARGET_PX = 44;

/** The widest screen the phone header rules cover (the `max-width: 767px` media query). */
export const PHONE_WIDTH_PX = 767;

/**
 * Fails the step when the condition does not hold. Vitest's `expect` without a matcher asserts nothing.
 * @param {boolean} condition - The condition that must hold.
 * @param {string} message - The failure message.
 */
export function check(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

const registry: StepDefinition[] = [];

export function step(
  expression: string,
  handler: (...args: readonly string[]) => void | Promise<void>,
): void {
  const wrapped: StepHandler = async (context, ...args) => {
    await handler(...args);
    return context;
  };
  registry.push({ expression, handler: wrapped });
}

export function codexComposerSteps(): readonly StepDefinition[] {
  return registry;
}

let page: Page | null = null;

/** Forgets the page a scenario built; `verify.ts` calls this after every scenario. */
export function resetCodexComposer(): void {
  page?.window.close();
  page = null;
  forgetScenario();
}

// --- The page ----------------------------------------------------------------------------

interface Page {
  readonly window: Window;
  readonly document: Document;
  readonly textarea: HTMLTextAreaElement;
  readonly form: HTMLFormElement;
  submits: number;
  clears: number;
  hook?: { mounted: () => void; beforeUpdate: () => void; updated: () => void };
}

// The window the keys read: its width comes from the layout binding's viewport and its pointer from the pointer step.
// The keys read the pointer only; the width is there so a rule that read it would change the outcome, and the cross
// rows would catch it.
const view = {
  get innerWidth(): number {
    return recallOr("codexViewport", { height: 800, width: 1280 }).width;
  },
  matchMedia(query: string) {
    // Only the pointer queries are evaluated. Any other query is a width or a preference the double cannot answer, so it
    // throws rather than answering false and letting a width rule pass unseen.
    if (query === "(display-mode: standalone)") {
      return asDouble<MediaQueryList>({
        addEventListener() {
          // The double's media query never changes, so no listener is ever called.
        },
        matches: false,
        media: query,
        removeEventListener() {
          // The double's media query never changes, so no listener is ever called.
        },
      });
    }
    if (!/^\(pointer: (?:coarse|fine)\)$/u.test(query)) {
      throw new Error(`the matchMedia double does not evaluate ${query}`);
    }
    return {
      addEventListener() {
        // The double's media query never changes, so no listener is ever called.
      },
      matches: query === "(pointer: coarse)" && recallOr("codexCoarse", false),
      media: query,
      removeEventListener() {
        // The double's media query never changes, so no listener is ever called.
      },
    };
  },
};

/** Builds the Codex message box and the Clear chat controls, markup as `chat_live.ex` renders them. */
const CHAT_PAGE_MARKUP = `
  <main class="chat-shell">
    <div class="chat-header">
      <button type="button" class="chat-options-toggle" data-role="chat-options-toggle" aria-expanded="false" aria-controls="chat-options">Options</button>
      <div id="chat-options" class="chat-actions" data-role="chat-options">
        <div class="clear-chat" data-role="clear-chat-group">
          <button type="button" class="clear-chat-button" data-role="clear-chat" aria-expanded="false" aria-controls="clear-chat-confirm">Clear chat</button>
          <div id="clear-chat-confirm" class="clear-chat-confirm" role="alertdialog" aria-label="Confirm clearing the chat" aria-describedby="clear-chat-question" data-role="clear-chat-confirm" hidden>
            <p id="clear-chat-question" class="clear-chat-question">Delete all messages?</p>
            <button type="button" class="clear-chat-cancel" data-role="clear-chat-cancel">Cancel</button>
            <button type="button" class="clear-chat-yes" data-role="clear-chat-yes">Yes, delete</button>
          </div>
        </div>
      </div>
    </div>
    <div id="chat-conversation" class="conversation"></div>
    <form id="chat-composer-form" class="composer">
      <textarea id="chat-composer" data-role="chat-composer" aria-describedby="chat-composer-hint" rows="1"></textarea>
      <button type="submit" class="send-button">Send</button>
      <p id="chat-composer-hint" class="composer-hint" data-role="composer-hint"><span class="hint-keyboard">Enter to send, Shift+Enter for a new line</span><span class="hint-touch">Shift+Enter to send</span></p>
    </form>
  </main>`;

function openPage(): Page {
  const window = new Window({ url: "http://localhost/chat" });
  const { document } = window;
  document.body.innerHTML = CHAT_PAGE_MARKUP;
  const textarea = asDouble<HTMLTextAreaElement>(
    document.querySelector("textarea"),
  );
  const form = asDouble<HTMLFormElement>(document.querySelector("form"));
  const built: Page = {
    clears: 0,
    document: asDouble<Document>(document),
    form,
    submits: 0,
    textarea,
    window,
  };
  // The same hook app.js registers on the message box. It mounts before the submit model, so it records the sent text
  // first, as LiveView's own submit handling runs after the form's listeners.
  const hook = asDouble<{
    el: HTMLElement;
    mounted: () => void;
    beforeUpdate: () => void;
    updated: () => void;
  }>(Object.assign(Object.create(ChatComposer), { el: textarea }));
  hook.mounted();
  built.hook = hook;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    built.submits += 1;
    // The box is empty straight after a send in this model. The server's own clear, in the reply patch, is modelled by
    // "Codex finishes the reply".
    built.textarea.value = "";
  });
  document
    .querySelector("[data-role='clear-chat-yes']")
    ?.addEventListener("click", () => {
      built.clears += 1;
    });
  installComposerKeys(
    asDouble<Parameters<typeof installComposerKeys>[0]>(window),
    asDouble<Parameters<typeof installComposerKeys>[1]>(view),
  );
  // The same wiring as app.js: a pointer press on Send does not move keyboard focus off the box.
  keepFocusOnSendPress(
    asDouble<Parameters<typeof keepFocusOnSendPress>[0]>(window),
  );
  installChatControls(asDouble<Document>(document));
  return built;
}

export function currentPage(): Page {
  page ??= openPage();
  return page;
}

/**
 * Dispatches a key press as the browser does; a key the page does not prevent types its newline.
 * @param {string} key - The key name.
 * @param {Readonly<{ shiftKey?: boolean; isComposing?: boolean }>} [options] - The key's modifier and composition state.
 */
export function press(
  key: string,
  options: Readonly<{ shiftKey?: boolean; isComposing?: boolean }> = {},
): void {
  const built = currentPage();
  // The keydown is dispatched even to a disabled box: the production guard in chat_keys.js must be what stops a send.
  const target = built.document.activeElement ?? built.document.body;
  const down = new built.window.KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    isComposing: options.isComposing ?? false,
    key,
    shiftKey: options.shiftKey ?? false,
  });
  target.dispatchEvent(asDouble<Event>(down));
  if (
    !down.defaultPrevented &&
    key === "Enter" &&
    options.isComposing !== true &&
    target === built.textarea
  ) {
    built.textarea.value += "\n";
  }
}

export function click(selector: string): void {
  const element = currentPage().document.querySelector<HTMLElement>(selector);
  if (!element) {
    throw new Error(`no element matches ${selector}`);
  }
  element.click();
}
