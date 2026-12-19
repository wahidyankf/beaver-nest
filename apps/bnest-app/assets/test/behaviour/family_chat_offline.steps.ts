import { STATUS } from "../../js/family_chat/outbox.js";
import { loadServiceWorker } from "../support/service_worker";
import {
  activate,
  createDevice,
  hasActivePage,
  messageRows,
  openRoomPage,
  otherMember,
  sendThroughComposer,
  server,
  setDeviceOnline,
  settle,
} from "./support/browser_room";
import type { Page } from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import {
  clientMessageId,
  ensureConversation,
  assertThat,
  expectStatus,
  step,
} from "./family_chat_steps_base.steps";

// --- Rule: Service worker cache -------------------------------------------------

let serviceWorker: ReturnType<typeof loadServiceWorker> | null = null;

let cachedByWorker: string[] = [];

function isStaticBuildPath(pathname: string): boolean {
  return (
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/images/") ||
    pathname === "/manifest.webmanifest"
  );
}

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The service worker cache stores no authenticated content
step("a visitor opens {string} and exchanges messages", async (pathname) => {
  const worker = loadServiceWorker();
  await worker.install();
  await worker.activate();
  // The room's navigation and its GraphQL traffic both pass the worker; it must keep neither in Cache Storage.
  await worker.fetch(pathname, { mode: "navigate" });
  await worker.fetch("/api/graphql", { method: "POST" });
  serviceWorker = worker;
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The service worker cache stores no authenticated content
step("the service worker's Cache Storage is inspected", () => {
  assertThat(serviceWorker !== null, "no service worker was loaded");
  cachedByWorker = serviceWorker?.cachedPathnames() ?? [];
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The service worker cache stores no authenticated content
step("it contains only static build assets", () => {
  assertThat(cachedByWorker.length > 0, "the worker cached nothing to judge");
  const notStatic = cachedByWorker.filter(
    (pathname) => !isStaticBuildPath(pathname),
  );
  assertThat(
    notStatic.length === 0,
    `Cache Storage holds non-static entries ${notStatic.join(", ")}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The service worker cache stores no authenticated content
step("it contains no navigation response, message, or GraphQL response", () => {
  const sensitive = cachedByWorker.filter(
    (pathname) =>
      pathname.startsWith("/family-chat") ||
      pathname.startsWith("/api/") ||
      pathname === "/",
  );
  assertThat(
    sensitive.length === 0,
    `Cache Storage holds a navigation, message or GraphQL response ${sensitive.join(", ")}`,
  );
});

// --- Rule: Release candidate proof ------------------------------------

step("Caddy has promoted the release candidate", () => {
  // The candidate is freshly promoted: no member has opened the room
  // against it yet, and its wire holds no requests from a previous route.
  assertThat(!hasActivePage(), "a page is already open against the candidate");
  assertThat(
    server().wire.length === 0,
    "the candidate already served requests",
  );
});

step("two members each open {string}", async (pathname) => {
  ensureConversation();
  const first = await openRoomPage({ pathname });
  const second = await openRoomPage({
    device: createDevice(),
    member: otherMember("Bunda"),
    pathname,
  });
  remember("members", [first, second]);
});

step("one member queues a message while offline", async () => {
  const [first] = recall<Page[]>("members");
  if (!first) {
    throw new Error("no members opened the room");
  }
  activate(first);
  setDeviceOnline(first.device, false);
  const id = await sendThroughComposer("Queued while offline", first);
  assertThat(id !== null, "the room refused to queue the message");
  remember("clientMessageId", id);
  await expectStatus(id ?? "", STATUS.WAITING);
});

step("the offline member's connection is restored", async () => {
  const [first] = recall<Page[]>("members");
  if (!first) {
    throw new Error("no members opened the room");
  }
  activate(first);
  remember("wireMark", server().wire.length);
  setDeviceOnline(first.device, true);
  await settle(first);
});

step(
  "the offline member's queued message drains exactly once after reconnect",
  async () => {
    const id = clientMessageId();
    await expectStatus(id, STATUS.SENT);
    const committed = server().sendAttempts.filter(
      (attempt) =>
        attempt.clientMessageId === id && attempt.outcome === "commit",
    );
    assertThat(
      committed.length === 1,
      `the message was sent ${committed.length} times`,
    );
    const stored = server().messages.filter(
      (message) => message.body === "Queued while offline",
    );
    assertThat(stored.length === 1, `the server holds ${stored.length} copies`);
    const after = server()
      .wire.slice(recall<number>("wireMark"))
      .some(
        (event) =>
          event.operation === "SendFamilyChatMessage" &&
          event.variables["clientMessageId"] === id,
      );
    assertThat(after, "the message did not drain after the reconnect");
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Two members prove draft, offline queue, and exact-once catch-up on the promoted candidate
step("neither member sees a duplicate or lost message", async () => {
  const expected = server()
    .messages.map((message) => message.id)
    .toSorted();
  for (const page of recall<Page[]>("members")) {
    activate(page);
    // oxlint-disable-next-line eslint/no-await-in-loop -- each step settles before the next one starts, so the page state is read in order
    await settle(page);
    const shown = messageRows(page)
      .map((row) => row.dataset["messageId"] ?? "")
      .toSorted();
    assertThat(
      JSON.stringify(shown) === JSON.stringify(expected),
      `${page.member.displayName} sees ${JSON.stringify(shown)}, the room holds ${JSON.stringify(expected)}`,
    );
  }
});
