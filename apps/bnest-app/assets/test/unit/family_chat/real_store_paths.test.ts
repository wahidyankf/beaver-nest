// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for the quieter paths of the real store (`js/family_chat/real_store.js`): a reconcile
// with no pending row, a live arrival already on screen or beyond the rendered window, an empty older page, the roving
// stop it reports, and the resume anchor placed again once the web fonts arrive.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scrollToResumeAnchor } from "../../../js/family_chat/message_render.js";
import { createRealStore } from "../../../js/family_chat/real_store.js";
import type { RenderableMessage } from "../../../js/family_chat/real_store.js";
import { asDouble, must } from "../../support/boundary";

const ROLES: Readonly<Record<string, string>> = {
  empty: "empty",
  history: "history",
  list: "message-list",
  liveRegion: "live-region",
  loadOlder: "load-older",
  newMessages: "new-messages",
  scrollAnchor: "scroll-anchor",
};

/**
 * Lays out the history fixture on the page and returns its elements by name.
 *
 * @returns {Record<string, HTMLElement>} The history elements, keyed by name.
 */
function mountHistoryElements(): Record<string, HTMLElement> {
  document.body.innerHTML = `
    <div data-role="family-chat-history">
      <button data-role="family-chat-load-older"></button>
      <p data-role="family-chat-empty"></p>
      <ol data-role="family-chat-message-list"></ol>
      <span data-role="family-chat-scroll-anchor"></span>
    </div>
    <button data-role="family-chat-new-messages"></button>
    <p data-role="family-chat-live-region"></p>
  `;
  return Object.fromEntries(
    Object.entries(ROLES).map(([name, role]) => [
      name,
      must(
        document.querySelector<HTMLElement>(
          `[data-role="family-chat-${role}"]`,
        ),
        name,
      ),
    ]),
  );
}

/**
 * A committed message from Bunda.
 *
 * @param {string} id - The message id.
 * @returns {RenderableMessage} The message.
 */
function message(id: string): RenderableMessage {
  return {
    body: `Message ${id}`,
    id,
    senderDisplayName: "Bunda",
    senderId: "u-bunda",
  };
}

let elements: Record<string, HTMLElement>;

/**
 * A real store over the history fixture.
 *
 * @returns {ReturnType<typeof createRealStore>} The store.
 */
function store(): ReturnType<typeof createRealStore> {
  return createRealStore({
    currentUserId: "u-me",
    elements:
      asDouble<Parameters<typeof createRealStore>[0]["elements"]>(elements),
    roomSlug: "ruang-keluarga",
  });
}

beforeEach(() => {
  elements = mountHistoryElements();
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("the real store: reconcile and live arrivals", () => {
  it("appends a reconciled send that has no pending row", () => {
    const real = store();
    real.renderInitial([message("1")], false);

    real.reconcile("client-gone", message("2"));

    expect(elements["list"]?.lastElementChild?.textContent).toContain(
      "Message 2",
    );
  });
  it("renders nothing more for a live arrival already on screen", async () => {
    const real = store();
    real.renderInitial([message("1")], false);

    await real.receiveRemoteMessage(message("1"));

    expect(elements["list"]?.children).toHaveLength(1);
  });
  it("reports a live arrival beyond the rendered window instead of appending it", async () => {
    const real = store();
    real.renderResumed({
      contextNodes: [message("1")],
      hasNewer: true,
      hasOlder: false,
      unreadNodes: [],
    });

    await real.receiveRemoteMessage(message("9"));

    expect(elements["list"]?.textContent).not.toContain("Message 9");
    expect(elements["liveRegion"]?.textContent).toBe(
      "New message from Bunda: Message 9",
    );
  });
});

describe("the real store: older pages and the stop", () => {
  it("adds nothing for an empty older page", () => {
    const real = store();
    real.renderInitial([message("5")], true);

    real.prependOlder([], false);

    expect(elements["list"]?.children).toHaveLength(1);
  });
  it("reports the message the roving stop is on", () => {
    const real = store();
    real.renderInitial([message("1"), message("2")], false);

    expect(real.rovingCurrent()?.dataset["messageId"]).toBe("2");
  });
});

describe("scrollToResumeAnchor", () => {
  it("places the anchor again once the web fonts have loaded", async () => {
    const target = must(elements["list"], "list");
    const ready = Promise.resolve();
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { ready },
    });
    try {
      scrollToResumeAnchor(
        asDouble<Parameters<typeof scrollToResumeAnchor>[0]>(elements),
        target,
      );
      await ready;

      expect(must(elements["history"], "history").scrollTop).toBe(0);
    } finally {
      Reflect.deleteProperty(document, "fonts");
    }
  });
});
