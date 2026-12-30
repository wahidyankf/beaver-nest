import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import type {
  WirePage,
  WireResponse,
  WireRoute,
  WireSocket,
} from "./family-chat-previous-revision.ts";

// The harness for the earlier-revision wire tests, which drive the wire without a browser: the page is a fake whose route
// handlers are captured, so the socket and HTTP handlers run against scripted frames.

// The wire imports extensionless TypeScript siblings, and this package is commonjs, so node --test needs hooks that
// resolve those names and load the app's TypeScript as modules. The judge test has the narrower form of these hooks.
function isModuleNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ERR_MODULE_NOT_FOUND"
  );
}

registerHooks({
  load(url, context, nextLoad) {
    if (/\/apps\/bnest-web-fe-e2e\/.*\.m?ts$/u.test(url)) {
      return nextLoad(url, { ...context, format: "module-typescript" });
    }
    return nextLoad(url, context);
  },
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!isModuleNotFound(error) || !specifier.startsWith(".")) {
        throw error;
      }
      for (const extension of [".ts", ".mts"]) {
        try {
          return nextResolve(specifier + extension, context);
        } catch {
          // Not this extension: try the next one.
        }
      }
      throw error;
    }
  },
});
export const wire = await import("./family-chat-previous-revision.ts");
const { previousRevisionFixture } =
  await import("./family-chat-previous-revision-judge.ts");

// The frozen previous bundle's documents: the wire replays these in place of what the page sends.
const FIXTURE = path.resolve(
  import.meta.dirname,
  "../../../../libs/ts-test-support/fixtures/family_chat_previous_revision.json",
);
const fixture = previousRevisionFixture(
  JSON.parse(readFileSync(FIXTURE, "utf8")),
);
export const documentOf = (operation: string): string => {
  const entry = fixture.previousClient.documents[operation];
  assert.ok(entry, `the frozen bundle has no ${operation} document`);
  return entry.document;
};

export const CONTROL_TOPIC = "__absinthe__:control";
export const ROOM = "ruang-keluarga";
export const frame = (...parts: readonly unknown[]): string =>
  JSON.stringify(parts);

export type Message = string | Buffer;
type Handler = (message: Message) => void;

export type FakeWebSocket = WireSocket;

/** A socket double: the page side the wire takes over, the messages each side was sent, and its handlers. */
export interface FakeSocket {
  readonly fromPage: (message: Message) => void;
  readonly fromServer: (message: Message) => void;
  readonly sent: { readonly toPage: Message[]; readonly toServer: Message[] };
  readonly socket: FakeWebSocket;
}

/**
 * A socket the wire takes over: its page side, and the server side it connects to.
 *
 * @returns {FakeSocket} The socket, the messages sent through it, and the way to deliver messages to its handlers.
 */
export function fakeSocket(): FakeSocket {
  const handlers: { fromPage?: Handler; fromServer?: Handler } = {};
  const toPage: Message[] = [];
  const toServer: Message[] = [];
  const sent = { toPage, toServer };
  const socket: FakeWebSocket = {
    connectToServer: () => ({
      onMessage: (handler: Handler) => {
        handlers.fromServer = handler;
      },
      send: (message: Message) => {
        sent.toServer.push(message);
      },
    }),
    onMessage: (handler: Handler) => {
      handlers.fromPage = handler;
    },
    send: (message: Message) => {
      sent.toPage.push(message);
    },
  };
  return {
    fromPage: (message: Message) => {
      handlers.fromPage?.(message);
    },
    fromServer: (message: Message) => {
      handlers.fromServer?.(message);
    },
    sent,
    socket,
  };
}
export type FakeLive = WireResponse;
export type FakeRoute = WireRoute<FakeLive>;

/** The handlers the wire registered on a fake page, for a test to call as the browser would. */
export interface FakeRoutes {
  http?: (route: FakeRoute) => unknown;
  socket?: (socket: FakeWebSocket) => unknown;
}

/** A fake page and the handlers the wire registered on it. */
export interface FakePage {
  readonly page: WirePage<FakeLive>;
  readonly routes: FakeRoutes;
}

/**
 * A page that keeps the handlers the wire registers, so a test can call them as the browser would.
 *
 * @returns {FakePage} The page, and the handlers registered on it.
 */
export function fakePage(): FakePage {
  const routes: FakeRoutes = {};
  const page: WirePage<FakeLive> = {
    route: async (_pattern, handler): Promise<void> => {
      routes.http = handler;
    },
    routeWebSocket: async (_pattern, handler): Promise<void> => {
      routes.socket = handler;
    },
  };
  return { page, routes };
}

/** A page armed as the rollback floor arms it, with the socket the wire took over. */
export interface ArmedPage {
  readonly routes: FakeRoutes;
  readonly ws: FakeSocket;
}

/**
 * A page armed as the rollback floor arms it: the previous bundle's documents replayed, and every document judged.
 *
 * @returns {Promise<ArmedPage>} The page's handlers, and the socket the wire took over.
 */
export async function armedPage(): Promise<ArmedPage> {
  const { page, routes } = fakePage();
  await wire.sendPreviousBundleDocuments(page);
  wire.judgeAgainstRolledBackSlot(page);
  const ws = fakeSocket();
  assert.ok(routes.socket, "the socket route was not registered");
  await routes.socket(ws.socket);
  return { routes, ws };
}
