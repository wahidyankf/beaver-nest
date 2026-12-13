import { asDouble } from "../../support/boundary";
import { vi } from "vitest";
import { findElements } from "../../../js/family_chat/elements.js";
import { type FakeSocket, type Member } from "../../support/graphql_server";
import { type Bundle, type Device, type Page } from "./browser_room.part1";
import {
  LOGOUT_MODULE,
  ROOM_MODULE,
  ROOM_PATH,
  drainEventLoop,
  newPage,
  requireWorld,
  whenActive,
} from "./browser_room.part3";
import {
  type RawChannel,
  activate,
  requestFor,
  sentSubscription,
  wantsConnection,
} from "./browser_room.part8";
import {
  activePage,
  fakeUploadFor,
  renderLogoutForm,
  renderRoom,
  settle,
  storageOf,
} from "./browser_room.part6";
import { installLayout } from "./browser_room.part5";

function socketFor(page: Page) {
  const client = requireWorld().server.clientFor(page.member);
  return async (socketPath: string) => {
    const raw = asDouble<FakeSocket>(await client.connectSocket(socketPath));
    page.sockets.push(raw);
    function connect(): void {
      wantsConnection.add(raw);
      if (page.device.online) raw.connect();
    }
    return {
      onOpen: (callback: () => void) =>
        raw.onOpen(() => whenActive(page, callback)),
      connect,
      disconnect: (callback?: () => void) => {
        wantsConnection.delete(raw);
        raw.disconnect(callback);
      },
      channel: (topic: string, params: unknown) => {
        const channel = asDouble<RawChannel>(raw.channel(topic, params));
        return {
          join: () => channel.join(),
          push: (event: string, payload: Record<string, unknown>) => {
            if (event !== "doc") return channel.push(event, payload);
            const sent = sentSubscription(page, payload);
            return channel.push(event, sent.payload, sent.receipt);
          },
          on: (
            event: string,
            handler: (payload: Record<string, unknown>) => void,
          ) =>
            channel.on(event, (payload) =>
              whenActive(page, () => handler(payload)),
            ),
          off: (event: string) => channel.off(event),
        };
      },
    };
  };
}

/**
 * Polls rather than awaiting a fixed number of turns: the paths under proof
 * chain several promises each, and a fixed `await` count is the kind of
 * assertion that passes until one more link is added to the chain.
 */
export async function waitFor(
  predicate: () => boolean,
  describe: string,
  attempts = 500,
): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return;
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn lets the queued work run before the next check, so the turns cannot overlap
    await new Promise((resolve) => {
      setTimeout(resolve, 1);
    });
  }
  throw new Error(`timed out waiting for ${describe}`);
}

/**
 * Loads `pathname` for `member` on `device`, the way a browser navigation
 * and `app.js` do. Every room serves replies: the shell always reports them on.
 */
export async function openRoomPage(
  options: {
    member?: Member;
    device?: Device;
    pathname?: string;
    bundle?: Bundle;
  } = {},
): Promise<Page> {
  const current = requireWorld();
  const member = options.member ?? current.visitor;
  const clientDevice = options.device ?? current.device;
  const pathname = options.pathname ?? ROOM_PATH;
  const worker = clientDevice.serviceWorker;
  if (worker) {
    await worker.fetch(pathname, { mode: "navigate" });
    await worker.fetch("/assets/css/app.css");
    await worker.fetch("/assets/js/app.js");
  }
  const page = newPage(
    "room",
    member,
    clientDevice,
    pathname,
    renderRoom(member),
  );
  page.bundle = options.bundle ?? "current";
  activate(page);
  installLayout(page);
  page.elements = findElements();
  vi.resetModules();
  const { initRoomFromDocument } = asDouble<{
    initRoomFromDocument: (
      collaborators: Record<string, unknown>,
    ) => Promise<Record<string, unknown> | null>;
    // oxlint-disable-next-line eslint/no-inline-comments -- the vite magic comment has to sit inside import()
  }>(await import(/* @vite-ignore */ ROOM_MODULE));
  page.room = await initRoomFromDocument({
    clock: page.clock,
    persistence: clientDevice.persistence,
    readStorage: storageOf(clientDevice.readStorage),
    request: requestFor(page),
    connectSocket: socketFor(page),
    ...fakeUploadFor(member),
  });
  if (!page.room)
    throw new Error("the rendered room shell did not boot a room");
  await settle(page);
  return page;
}

/** Leaves the page: its sockets close and its timers die with it. */
export async function closePage(page: Page): Promise<void> {
  if (page.closed) return;
  const current = requireWorld();
  await drainEventLoop(page);
  page.device.now = Math.max(page.device.now, page.clock.now());
  page.closed = true;
  for (const socket of page.sockets) {
    wantsConnection.delete(socket);
    socket.disconnect();
  }
  if (current.active === page) {
    page.restoreGlobals?.();
    page.restoreGlobals = null;
    current.active = null;
  }
  await page.window.happyDOM.close();
}

/** A reload: the same device and member, and a brand new JS runtime. */
export async function reloadPage(page: Page = activePage()): Promise<Page> {
  await closePage(page);
  return openRoomPage({
    member: page.member,
    device: page.device,
    pathname: new URL(page.window.location.href).pathname,
  });
}

/**
 * The home page's log-out form, wired the way `app.js` wires it, with this
 * device's outbox store. Submitting it ends the session on the server.
 */
export async function openHomePage(
  options: { member?: Member; device?: Device } = {},
): Promise<Page> {
  const current = requireWorld();
  const member = options.member ?? current.visitor;
  const clientDevice = options.device ?? current.device;
  const page = newPage(
    "home",
    member,
    clientDevice,
    "/",
    `<main class="home-shell">${renderLogoutForm(member)}</main>`,
  );
  activate(page);
  const form = page.document.querySelector("form");
  if (!form) throw new Error("the home page rendered no log-out form");
  // A form submission is a navigation: the browser carries it to the
  // server, which is the boundary this harness stands in for.
  Object.defineProperty(form, "submit", {
    configurable: true,
    value: () => {
      current.server.logout(member.id);
      page.navigatedTo = "/login";
    },
  });
  vi.resetModules();
  const { wireLogoutQueueClearing } = asDouble<{
    wireLogoutQueueClearing: (collaborators: Record<string, unknown>) => void;
    // oxlint-disable-next-line eslint/no-inline-comments -- the vite magic comment has to sit inside import()
  }>(await import(/* @vite-ignore */ LOGOUT_MODULE));
  wireLogoutQueueClearing({ persistence: clientDevice.persistence });
  return page;
}
