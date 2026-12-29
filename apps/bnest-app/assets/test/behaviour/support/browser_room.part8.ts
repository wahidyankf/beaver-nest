import { asDouble } from "../../support/boundary";
import { parseDocument } from "../../support/graphql_server";
import type { FakeSocket } from "../../support/graphql_server";
import type { Page, SentDocument } from "./browser_room.part1";
import { WINDOW_GLOBALS, pushGlobals } from "./browser_room.part7";
import { requireWorld } from "./browser_room.part3";
import { PREVIOUS_REVISION, untilActive } from "./browser_room.part6";

function installGlobals(page: Page): () => void {
  const source = asDouble<Record<string, unknown>>(page.window);
  const target = asDouble<Record<string, unknown>>(globalThis);
  const saved: { key: string; present: boolean; value: unknown }[] = [];

  function define(key: string, value: unknown): void {
    saved.push({ key, present: key in target, value: target[key] });
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value,
      writable: true,
    });
  }

  for (const key of WINDOW_GLOBALS) {
    const value = source[key];
    define(
      key,
      typeof value === "function" && /^[a-z]/u.test(key)
        ? asDouble<(...args: readonly unknown[]) => unknown>(value).bind(
            page.window,
          )
        : value,
    );
  }
  const push = pushGlobals(page);
  for (const [key, value] of Object.entries(push)) {
    define(key, value);
  }
  // `Notification`/`PushManager` must be absent, not undefined, on a device
  // without them: `detectDevicePushState` asks with `typeof`.
  for (const key of ["Notification", "PushManager"]) {
    if (!(key in push)) {
      saved.push({ key, present: key in target, value: target[key] });
      Reflect.deleteProperty(target, key);
    }
  }

  return () => {
    for (const entry of saved.toReversed()) {
      if (entry.present) {
        Object.defineProperty(globalThis, entry.key, {
          configurable: true,
          value: entry.value,
          writable: true,
        });
      } else {
        Reflect.deleteProperty(target, entry.key);
      }
    }
  };
}

/**
 * Makes `page` the tab the member is looking at.
 * @param {Page} page - The page to bring forward.
 */
export function activate(page: Page): void {
  const current = requireWorld();
  if (page.closed) {
    throw new Error("that page has been closed");
  }
  if (current.active === page) {
    return;
  }
  if (current.active) {
    current.active.restoreGlobals?.();
    current.active.restoreGlobals = null;
  }
  page.restoreGlobals = installGlobals(page);
  current.active = page;
  for (const waiter of page.activationWaiters.splice(0)) {
    waiter();
  }
  for (const task of page.pending.splice(0)) {
    task();
  }
}

/** The text a previous-bundle page's request reached the double with: the double reports it, the page keeps it. */
type Receipt = (document: string) => void;

/**
 * The document a page puts on the wire: its own, or, for a previous-bundle page, the previous bundle's frozen document
 * for the same operation. A previous-bundle page also gets a receipt, which the double calls with the text it receives;
 * the check reads that text back, so it is what the double got, not what this function chose.
 * @param {Page} page - The page that sends.
 * @param {SentDocument["channel"]} channel - The channel the document goes on.
 * @param {string} query - The GraphQL document.
 * @param {Readonly<Record<string, unknown>>} variables - The document's variables.
 * @returns {{ sent: { query: string; variables: Record<string, unknown> }; receipt?: Receipt }} The frames as sent.
 */
function sentFrames(
  page: Page,
  channel: SentDocument["channel"],
  query: string,
  variables: Readonly<Record<string, unknown>>,
): {
  sent: { query: string; variables: Record<string, unknown> };
  receipt?: Receipt;
} {
  if (page.bundle === "current") {
    return { sent: { query, variables } };
  }
  const { operation } = parseDocument(query);
  const frozen = PREVIOUS_REVISION.previousClient.documents[operation];
  const sent = frozen
    ? {
        query: frozen.document,
        variables: Object.fromEntries(
          Object.entries(variables).filter(([name]) =>
            frozen.variables.includes(name),
          ),
        ),
      }
    : { query, variables };
  const receipt: Receipt = (received) => {
    page.sentDocuments.push({ channel, operation, wire: received });
  };
  return { receipt, sent };
}

/**
 * The room's way to the server, as this page's network carries it.
 * @param {Page} page - The page that sends.
 * @returns {(query: string, variables: Record<string, unknown>) => Promise<unknown>} The request function.
 */
export function requestFor(
  page: Page,
): (
  query: string,
  variables: Readonly<Record<string, unknown>>,
) => Promise<unknown> {
  const client = requireWorld().server.clientFor(page.member);
  return async (
    query: string,
    variables: Readonly<Record<string, unknown>>,
  ) => {
    page.inflight += 1;
    try {
      const worker = page.device.serviceWorker;
      if (worker) {
        const answered = await worker.fetch("/api/graphql", { method: "POST" });
        if (answered !== null) {
          throw new Error("the service worker answered a GraphQL request");
        }
      }
      // Offline, nothing the member sends gets anywhere; what the page
      // already loaded (and loads from the same document) still renders.
      if (!page.device.online && query.includes("mutation")) {
        await new Promise((resolve) => {
          setTimeout(resolve, 0);
        });
        throw new TypeError("Failed to fetch");
      }
      const { sent, receipt } = sentFrames(page, "http", query, variables);
      const answer = await client.request(sent.query, sent.variables, receipt);
      await untilActive(page);
      return answer;
    } finally {
      page.inflight -= 1;
    }
  };
}

export interface RawChannel {
  join: (timeoutMs?: number) => unknown;
  leave: () => void;
  push: (
    event: string,
    payload: Readonly<Record<string, unknown>>,
    timeoutMs?: number,
  ) => unknown;
  on: (
    event: string,
    handler: (payload: Readonly<Record<string, unknown>>) => void,
  ) => void;
  off: (event: string) => void;
}

/**
 * Phoenix's `Socket`, as far as the room uses it, over the server's socket:
 * frames for a frozen page wait for it, and a socket the network dropped
 * reconnects when the network returns -- which is what phoenix's own
 * reconnect timer does.
 */
/** Sockets the room still wants connected: phoenix keeps retrying those. */
export const wantsConnection = new WeakSet<FakeSocket>();

/**
 * A subscription document as the page's bundle sends it, and the receipt the double answers to.
 * @param {Page} page - The page that subscribes.
 * @param {Readonly<Record<string, unknown>>} payload - The subscription payload the page built.
 * @returns {{ payload: Record<string, unknown>; receipt: Receipt | undefined }} The payload to send and the receipt to answer with.
 */
export function sentSubscription(
  page: Page,
  payload: Readonly<Record<string, unknown>>,
): { payload: Record<string, unknown>; receipt: Receipt | undefined } {
  const { sent, receipt } = sentFrames(
    page,
    "socket",
    String(payload["query"]),
    asDouble<Record<string, unknown>>(payload["variables"] ?? {}),
  );
  return { payload: { ...payload, ...sent }, receipt };
}
