// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/chat_controls.js` (ADR 005, decisions 2 to 4): the options panel, the Clear chat
// confirmation and its focus, Escape, and the raw or rendered view of a visitor message. The listeners are delegated on
// the document, so they are installed once and each test rebuilds only the page markup.

import { asDom, asDouble } from "../support/boundary";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { installChatControls } from "../../js/chat_controls.js";
import {
  keepConversationDrawerState,
  setConversationDrawer,
} from "../../js/conversation_drawer.js";
import {
  installChatControlsOnce,
  DRAWER_PAGE,
  click,
  drawerElements,
  el,
  pressKey,
} from "./chat_controls_support";

/**
 * The drawer's three roles answer by selector; any other selector finds nothing.
 *
 * @param {object} elements - The drawer's toggle, scrim and drawer.
 * @returns {(selector: string) => unknown} A `querySelector` double.
 */
function drawerQuerySelector(
  elements: Readonly<{
    drawer: unknown;
    toggle: unknown;
    scrim: unknown;
  }>,
): (selector: string) => unknown {
  const roles = new Map<string, unknown>([
    ["[data-role='conversation-rail']", elements.drawer],
    ["[data-role='conversations-toggle']", elements.toggle],
    ["[data-role='conversation-scrim']", elements.scrim],
  ]);
  return (selector) => (roles.has(selector) ? roles.get(selector) : null);
}

beforeAll(() => {
  installChatControlsOnce();
});

describe("the conversation drawer: opening and closing", () => {
  beforeEach(() => {
    document.body.innerHTML = DRAWER_PAGE;
  });
  it("the Chats toggle opens the drawer, reports it open, and moves focus inside", () => {
    click("[data-role='conversations-toggle']");

    expect(
      el("[data-role='conversation-rail']").classList.contains("is-open"),
    ).toBe(true);
    expect(
      el("[data-role='conversations-toggle']").getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      el("[data-role='conversation-scrim']").classList.contains("is-open"),
    ).toBe(true);
    expect(document.activeElement).toBe(el("[data-role='conversation-close']"));
  });
  // @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor opens and closes the conversation drawer
  it("the Chats toggle closes the drawer and returns focus to the toggle", () => {
    click("[data-role='conversations-toggle']");
    click("[data-role='conversations-toggle']");

    expect(
      el("[data-role='conversation-rail']").classList.contains("is-open"),
    ).toBe(false);
    expect(
      el("[data-role='conversations-toggle']").getAttribute("aria-expanded"),
    ).toBe("false");
    expect(document.activeElement).toBe(
      el("[data-role='conversations-toggle']"),
    );
  });
});

describe("the conversation drawer: the scrim, a new chat and rename", () => {
  beforeEach(() => {
    document.body.innerHTML = DRAWER_PAGE;
  });
  it("the close button closes the drawer and returns focus to the toggle", () => {
    click("[data-role='conversations-toggle']");
    click("[data-role='conversation-close']");

    expect(
      el("[data-role='conversation-rail']").classList.contains("is-open"),
    ).toBe(false);
    expect(document.activeElement).toBe(
      el("[data-role='conversations-toggle']"),
    );
  });
  it("a tap on the scrim closes the drawer", () => {
    click("[data-role='conversations-toggle']");
    click("[data-role='conversation-scrim']");

    expect(
      el("[data-role='conversation-rail']").classList.contains("is-open"),
    ).toBe(false);
    expect(document.activeElement).toBe(
      el("[data-role='conversations-toggle']"),
    );
  });
  // @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Opening a conversation from the drawer closes the drawer
  it("opening a conversation closes the drawer and returns focus to the toggle", () => {
    click("[data-role='conversations-toggle']");
    click("[data-role='select-conversation']");

    expect(
      el("[data-role='conversation-rail']").classList.contains("is-open"),
    ).toBe(false);
    expect(document.activeElement).toBe(
      el("[data-role='conversations-toggle']"),
    );
  });
});

describe("the conversation drawer: Escape", () => {
  beforeEach(() => {
    document.body.innerHTML = DRAWER_PAGE;
  });
  it("starting a new chat closes the drawer", () => {
    click("[data-role='conversations-toggle']");
    click("[data-role='new-conversation']");

    expect(
      el("[data-role='conversation-rail']").classList.contains("is-open"),
    ).toBe(false);
  });
  it("the rename toggle leaves the drawer open", () => {
    click("[data-role='conversations-toggle']");
    click("[data-role='rename-toggle']");

    expect(
      el("[data-role='conversation-rail']").classList.contains("is-open"),
    ).toBe(true);
  });
  it("Escape from inside the drawer closes it, returns focus to the toggle, and stops the default", () => {
    click("[data-role='conversations-toggle']");
    el("[data-role='conversation-close']").focus();
    const escape = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Escape",
    });
    el("[data-role='conversation-close']").dispatchEvent(escape);

    expect(
      el("[data-role='conversation-rail']").classList.contains("is-open"),
    ).toBe(false);
    expect(escape.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(
      el("[data-role='conversations-toggle']"),
    );
  });
});

describe("the conversation drawer: Escape layers", () => {
  beforeEach(() => {
    document.body.innerHTML = DRAWER_PAGE;
  });
  it("Escape from the message box closes the drawer but leaves focus in the message box", () => {
    click("[data-role='conversations-toggle']");
    const box = el("[data-role='chat-composer']");
    box.focus();
    pressKey("[data-role='chat-composer']", "Escape");

    expect(
      el("[data-role='conversation-rail']").classList.contains("is-open"),
    ).toBe(false);
    expect(document.activeElement).toBe(box);
  });
  it("Escape does nothing when the drawer is already closed", () => {
    const escape = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Escape",
    });
    el("[data-role='conversations-toggle']").dispatchEvent(escape);

    expect(escape.defaultPrevented).toBe(false);
  });
  it("Escape closes an open confirmation before the drawer", () => {
    click("[data-role='conversations-toggle']");
    click("[data-role='clear-chat']");
    pressKey("[data-role='clear-chat-cancel']", "Escape");

    expect(el("[data-role='clear-chat-confirm']").hidden).toBe(true);
    expect(
      el("[data-role='conversation-rail']").classList.contains("is-open"),
    ).toBe(true);
  });
});

describe("the conversation drawer: LiveView patches", () => {
  beforeEach(() => {
    document.body.innerHTML = DRAWER_PAGE;
  });
  it("a LiveView patch keeps the open drawer and its toggle in step", () => {
    click("[data-role='conversations-toggle']");
    const drawer = el("[data-role='conversation-rail']");
    const replacement = asDom<HTMLElement>(drawer.cloneNode(false));
    keepConversationDrawerState(drawer, replacement);

    expect(replacement.classList.contains("is-open")).toBe(true);

    const toggle = el("[data-role='conversations-toggle']");
    const toggleReplacement = asDom<HTMLElement>(toggle.cloneNode(false));
    keepConversationDrawerState(toggle, toggleReplacement);

    expect(toggleReplacement.getAttribute("aria-expanded")).toBe("true");
  });
  it("a LiveView patch leaves a closed drawer closed", () => {
    const drawer = el("[data-role='conversation-rail']");
    const replacement = asDom<HTMLElement>(drawer.cloneNode(false));
    keepConversationDrawerState(drawer, replacement);

    expect(replacement.classList.contains("is-open")).toBe(false);
  });
});

describe("the conversation drawer: the desktop width", () => {
  beforeEach(() => {
    document.body.innerHTML = DRAWER_PAGE;
  });
  it("reaching the desktop width closes the drawer through its media query", () => {
    const { toggle, scrim, drawer } = drawerElements();
    const listenerHost: { current: (() => void) | null } = { current: null };
    const query = {
      addEventListener: (...args: readonly unknown[]) => {
        listenerHost.current = asDouble<() => void>(args[1]);
      },
      matches: false,
    };
    let observedQuery = "";
    const fakeDocument = {
      addEventListener: () => {
        // The double never delivers an event.
      },
      defaultView: {
        matchMedia: (media: string) => {
          observedQuery = media;
          return query;
        },
      },
      querySelector: drawerQuerySelector({ drawer, scrim, toggle }),
    };
    installChatControls(asDouble<Document>(fakeDocument));

    expect(observedQuery).toBe("(min-width: 42rem)");

    setConversationDrawer(asDouble<Document>(fakeDocument), true, {
      keepFocus: true,
    });
    expect(drawer.classList.contains("is-open")).toBe(true);

    query.matches = false;
    listenerHost.current?.();
    expect(drawer.classList.contains("is-open")).toBe(true);

    query.matches = true;
    listenerHost.current?.();
    expect(drawer.classList.contains("is-open")).toBe(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });
});
