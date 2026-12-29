// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for how the real store places committed messages: in server-id order whatever order they
// arrive in, the newest id it reports never goes backwards, and any committed row clears the empty-room notice.

import { beforeEach, describe, expect, it } from "vitest";
import {
  compareMessageIds,
  createRealStore,
} from "../../../js/family_chat/real_store.js";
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

let elements: Record<string, HTMLElement>;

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

function message(id: string): RenderableMessage {
  return {
    body: `Message ${id}`,
    id,
    senderDisplayName: "Bunda",
    senderId: "u-bunda",
  };
}

function store(): ReturnType<typeof createRealStore> {
  return createRealStore({
    currentUserId: "u-me",
    elements:
      asDouble<Parameters<typeof createRealStore>[0]["elements"]>(elements),
    roomSlug: "ruang-keluarga",
  });
}

// The ids of the committed rows, in the order the list shows them.
function shownIds(): string[] {
  return [
    ...must(elements["list"], "list").querySelectorAll<HTMLElement>(
      "[data-message-id]",
    ),
  ].map((row) => must(row.dataset["messageId"], "message id"));
}

beforeEach(() => {
  elements = mountHistoryElements();
});

describe("the real store: committed messages", () => {
  it("places a message that arrives late in server-id order, comparing ids as numbers", async () => {
    const s = store();
    s.renderInitial([message("8"), message("10")], false);

    await s.receiveRemoteMessage(message("9"));

    expect(shownIds()).toEqual(["8", "9", "10"]);
    expect(s.newestId()).toBe("10");
  });

  // @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message that arrives early is shown in its server order
  it("places an own message reconciled after a newer message in server order, not where it was typed", async () => {
    const s = store();
    s.renderPending(
      asDouble<never>({
        body: "Mine",
        clientMessageId: "client-1",
        senderDisplayName: "Bunda",
        senderId: "u-me",
      }),
    );
    await s.receiveRemoteMessage(message("6"));
    s.reconcile("client-1", message("7"));

    expect(shownIds()).toEqual(["6", "7"]);
  });

  it("never moves the newest id back when an older message is reconciled late", async () => {
    const s = store();
    s.renderInitial([message("5")], false);
    await s.receiveRemoteMessage(message("7"));

    s.reconcile("client-1", message("6"));

    expect(s.newestId()).toBe("7");
    expect(shownIds()).toEqual(["5", "6", "7"]);
  });

  it("clears the empty-room notice when a committed message arrives", async () => {
    const s = store();
    s.renderInitial([], false);
    expect(must(elements["empty"], "empty").hidden).toBe(false);

    await s.receiveRemoteMessage(message("5"));

    expect(must(elements["empty"], "empty").hidden).toBe(true);
  });

  it("clears the empty-room notice when a committed message is reconciled", () => {
    const s = store();
    s.renderInitial([], false);

    s.reconcile("client-1", message("5"));

    expect(must(elements["empty"], "empty").hidden).toBe(true);
  });
});

describe("compareMessageIds", () => {
  it("orders decimal server ids as numbers, and reports equal ids as equal", () => {
    expect(compareMessageIds("9", "10")).toBeLessThan(0);
    expect(compareMessageIds("10", "9")).toBeGreaterThan(0);
    expect(compareMessageIds("10", "10")).toBe(0);
  });

  it("orders other ids as text, and reports equal text as equal", () => {
    expect(compareMessageIds("a-1", "b-2")).toBeLessThan(0);
    expect(compareMessageIds("b-2", "a-1")).toBeGreaterThan(0);
    expect(compareMessageIds("a-1", "a-1")).toBe(0);
  });
});
