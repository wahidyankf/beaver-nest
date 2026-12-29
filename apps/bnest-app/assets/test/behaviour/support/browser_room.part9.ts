import { asDouble } from "../../support/boundary";
import { vi } from "vitest";
import { findElements } from "../../../js/family_chat/elements.js";
import type { FakeSocket, Member } from "../../support/graphql_server";
import type { Bundle, Device, Page } from "./browser_room.part1";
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
  activate,
  requestFor,
  sentSubscription,
  wantsConnection,
} from "./browser_room.part8";
import type { RawChannel } from "./browser_room.part8";
import {
  activePage,
  fakeUploadFor,
  renderLogoutForm,
  renderRoom,
  settle,
  storageOf,
} from "./browser_room.part6";
import { installLayout } from "./browser_room.part5";

/** More polls than any path under proof needs before it settles. */
const WAIT_ATTEMPTS = 500;

function socketFor(page: Page) {
  const client = requireWorld().server.clientFor(page.member);
  return async (socketPath: string) => {
    const raw = asDouble<FakeSocket>(await client.connectSocket(socketPath));
    page.sockets.push(raw);
    function connect(): void {
      wantsConnection.add(raw);
      if (page.device.online) {
        raw.connect();
      }
    }
    return {
      channel: (topic: string, params: unknown) => {
        const channel = asDouble<RawChannel>(raw.channel(topic, params));
        return {
          join: (timeoutMs?: number) => channel.join(timeoutMs),
          leave: (): void => {
            channel.leave();
          },
          off: (event: string): void => {
            channel.off(event);
          },
          on: (
            event: string,
            handler: (payload: Readonly<Record<string, unknown>>) => void,
          ): void => {
            channel.on(event, (payload) => {
              whenActive(page, () => {
                handler(payload);
              });
            });
          },
          push: (
            event: string,
            payload: Readonly<Record<string, unknown>>,
            timeoutMs?: number,
          ) => {
            if (event !== "doc") {
              return channel.push(event, payload, timeoutMs);
            }
            const sent = sentSubscription(page, payload);
            // The page's receipt is told the document text as the server receives it.
            sent.receipt?.(String(sent.payload["query"]));
            return channel.push(event, sent.payload, timeoutMs);
          },
        };
      },
      connect,
      disconnect: (onDisconnected?: () => void) => {
        wantsConnection.delete(raw);
        raw.disconnect(onDisconnected);
      },
      onClose: (listener: () => void): void => {
        raw.onClose(() => {
          whenActive(page, listener);
        });
      },
      onOpen: (listener: () => void): void => {
        raw.onOpen(() => {
          whenActive(page, listener);
        });
      },
    };
  };
}

/**
 * Polls rather than awaiting a fixed number of turns: the paths under proof
 * chain several promises each, and a fixed `await` count is the kind of
 * assertion that passes until one more link is added to the chain.
 * @param {() => boolean} predicate - The condition to wait for.
 * @param {string} describe - What is awaited, for the failure message.
 * @param {number} [attempts] - The most polls to make.
 */
export async function waitFor(
  predicate: () => boolean,
  describe: string,
  attempts = WAIT_ATTEMPTS,
): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) {
      return;
    }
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
 * @param {Readonly<{ member?: Member; device?: Device; pathname?: string; bundle?: Bundle }>} [options] - The member, the device, and the path; defaults to the visitor's room.
 * @returns {Promise<Page>} The opened room page.
 */
export async function openRoomPage(
  options: Readonly<{
    member?: Member;
    device?: Device;
    pathname?: string;
    bundle?: Bundle;
  }> = {},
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
      collaborators: Readonly<Record<string, unknown>>,
    ) => Promise<Record<string, unknown> | null>;
    // oxlint-disable-next-line eslint/no-inline-comments -- the vite magic comment has to sit inside import()
  }>(await import(/* @vite-ignore */ ROOM_MODULE));
  page.room = await initRoomFromDocument({
    clock: page.clock,
    connectSocket: socketFor(page),
    persistence: clientDevice.persistence,
    readStorage: storageOf(clientDevice.readStorage),
    request: requestFor(page),
    ...fakeUploadFor(member),
  });
  if (!page.room) {
    throw new Error("the rendered room shell did not boot a room");
  }
  await settle(page);
  return page;
}

/**
 * Leaves the page: its sockets close and its timers die with it.
 * @param {Page} page - The page to leave.
 */
export async function closePage(page: Page): Promise<void> {
  if (page.closed) {
    return;
  }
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

/**
 * A reload: the same device and member, and a brand new JS runtime.
 * @param {Page} [page] - The page to reload.
 * @returns {Promise<Page>} The reloaded page.
 */
export async function reloadPage(page: Page = activePage()): Promise<Page> {
  await closePage(page);
  return openRoomPage({
    device: page.device,
    member: page.member,
    pathname: new URL(page.window.location.href).pathname,
  });
}

/**
 * The home page's log-out form, wired the way `app.js` wires it, with this
 * device's outbox store. Submitting it ends the session on the server.
 * @param {Readonly<{ member?: Member; device?: Device }>} [options] - The member and the device; defaults to the visitor's.
 * @returns {Promise<Page>} The opened home page.
 */
export async function openHomePage(
  options: Readonly<{ member?: Member; device?: Device }> = {},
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
  if (!form) {
    throw new Error("the home page rendered no log-out form");
  }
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
    wireLogoutQueueClearing: (
      collaborators: Readonly<Record<string, unknown>>,
    ) => void;
    // oxlint-disable-next-line eslint/no-inline-comments -- the vite magic comment has to sit inside import()
  }>(await import(/* @vite-ignore */ LOGOUT_MODULE));
  wireLogoutQueueClearing({ persistence: clientDevice.persistence });
  return page;
}
