import { asDouble } from "../../support/boundary";
import type {
  GraphqlServer,
  Member,
  PostOptions,
  ServerMessage,
} from "../../support/graphql_server";
import { ROOM_SLUG } from "./browser_room.part1";
import type { Device, Page } from "./browser_room.part1";
import { PREVIOUS_REVISION, activePage } from "./browser_room.part6";
import { clickOn, messageRows, typeText } from "./browser_room.part11";
import { requireWorld } from "./browser_room.part3";
import { waitFor } from "./browser_room.part9";

export function rowFor(
  id: string,
  page: Page = activePage(),
): HTMLElement | null {
  return (
    messageRows(page).find((row) => row.dataset["messageId"] === id) ?? null
  );
}

export function requireRow(id: string, page: Page = activePage()): HTMLElement {
  const row = rowFor(id, page);
  if (!row) {
    throw new Error(`message ${id} is not rendered`);
  }
  return row;
}

/**
 * The delivery status a pending row shows its reader.
 * @param {HTMLElement} row - The pending message row.
 * @returns {string} The status text shown.
 */
export function shownStatus(row: HTMLElement): string {
  return (
    row.querySelector('[data-role="family-chat-message-status"]')
      ?.textContent ?? ""
  );
}

export function announcement(page: Page = activePage()): string {
  return page.elements.liveRegion.textContent;
}

export function visibleRemediation(page: Page = activePage()): string {
  const element = page.elements.remediation;
  return element.hidden === true ? "" : element.textContent;
}

export function hidden(element: HTMLElement): boolean {
  return element.hidden !== false;
}

/**
 * Each document a previous-bundle page's request reached the double with that the previous bundle does not send, per
 * page and in order: the text the double received, compared with the frozen document for the operation. An operation
 * with no frozen document is a mismatch too, so a page cannot pass by sending a document the map lacks.
 * @returns {string[]} The documents the previous bundle would not have sent.
 */
export function previousBundleMismatches(): string[] {
  return requireWorld().pages.flatMap((page) =>
    page.sentDocuments.flatMap(({ channel, operation, wire }) => {
      const frozen = PREVIOUS_REVISION.previousClient.documents[operation];
      if (frozen === undefined) {
        return [
          `${operation} went over the ${channel} with no previous-bundle document`,
        ];
      }
      return wire === frozen.document
        ? []
        : [
            `${operation} went over the ${channel} as text the previous bundle does not send`,
          ];
    }),
  );
}

/** The routed slot is the rolled-back one from here on: it answers from the frozen earlier schema. */
export function rollBackServer(): void {
  requireWorld().server.rollBackTo(PREVIOUS_REVISION.rolledBackSlot.schema);
}

export function server(): GraphqlServer {
  return requireWorld().server;
}

export function visitor(): Member {
  return requireWorld().visitor;
}

export function device(): Device {
  return requireWorld().device;
}

export function namespaceOf(member: Member): string {
  return `${member.id}:${ROOM_SLUG}`;
}

/**
 * Records every pending row the room renders from here on, by the client
 * id it carries -- a pending row can be reconciled away before anyone
 * looks for it.
 * @param {Page} [page] - The page to watch.
 * @returns {string[]} The client ids, filled in as rows render.
 */
export function watchPendingRows(page: Page = activePage()): string[] {
  const seen: string[] = [];
  const observer = new page.window.MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        const row = asDouble<HTMLElement>(node);
        if (
          row.dataset["role"] === "family-chat-message" &&
          row.dataset["deliveryState"] !== "committed"
        ) {
          seen.push(row.dataset["messageId"] ?? "");
        }
      }
    }
  });
  observer.observe(asDouble<never>(page.elements.list), { childList: true });
  return seen;
}

/**
 * Composes and sends a message the way a member does: focus the input,
 * type, press Send. Returns the client id of the row it queued, or `null`
 * when the room refused it.
 * @param {string} body - The message text to send.
 * @param {Page} [page] - The page to send from.
 * @returns {Promise<string | null>} The queued client id, or null when nothing was queued.
 */
export async function sendThroughComposer(
  body: string,
  page: Page = activePage(),
): Promise<string | null> {
  const queued = watchPendingRows(page);
  page.elements.input.focus();
  page.elements.input.value = "";
  typeText(body);
  await clickOn(page.elements.send);
  await waitFor(
    () => queued.length > 0 || visibleRemediation(page) !== "",
    "the composed message to be queued or refused",
  );
  return queued[0] ?? null;
}

/**
 * What the visitor's send of `clientMessageId` committed as, if it did.
 * @param {string} clientMessageId - The client id of the send.
 * @param {Member} [member] - The member who sent it.
 * @returns {ServerMessage | undefined} The committed message, or undefined.
 */
export function committedFor(
  clientMessageId: string,
  member: Member = visitor(),
): ServerMessage | undefined {
  return server().committedFor(member.id, clientMessageId);
}

export function post(options: PostOptions): ServerMessage {
  return server().post(options);
}
