import { asDouble, fromJson } from "../../support/boundary";
// The browser the frontend Gherkin scenarios of
// specs/apps/bnest/web-fe/behaviours/family_chat.feature run in.
//
// A scenario opens the production room exactly the way `app.js` does: the
// shipped `room.html.heex` shell is rendered into a happy-dom page, a fresh
// copy of `js/family_chat.js` is imported (`vi.resetModules`, so nothing a
// previous page load kept in module state survives -- a reload here is a
// reload), and `initRoomFromDocument` boots it. What a scenario cannot hand
// a browser, it hands the room as the collaborators `initRoom` already takes
// as parameters, each one a stand-in for something outside the browser tab:
//
// - `request` and `connectSocket` reach `graphql_server.ts`, an in-process
//   server that answers with the server's own contracts;
// - `persistence` and `readStorage` are this device's IndexedDB and
//   localStorage, which outlive every page load;
// - `clock` is the page's timers, advanced only when a scenario says time
//   passes.
//
// Everything else is the browser's, modelled here rather than in the room:
// layout (a fixed row height and history viewport, so scroll positions and
// "is it on screen" are arithmetic), the default actions of key and pointer
// input (Tab moves focus, Enter in a textarea inserts a newline, a press on
// a button focuses it unless the press was cancelled), the network going
// away, and a tab being backgrounded.
//
// Several pages can be open at once (two members, or one member's room and
// home page), but only one is the active tab: production modules read the
// ambient `window`/`document`, so the active page's are installed on
// `globalThis`. A page that is not active is frozen -- whatever reaches it
// (a socket push, a request's answer) waits until it is activated again --
// which is also what keeps one page's rendering out of another's document.
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Member, SchemaSnapshot } from "../../support/graphql_server";
import {
  HOME_TEMPLATE,
  ROOM_NAME,
  ROOM_TEMPLATE,
  requireWorld,
  currentWorld,
} from "./browser_room.part3";
import {
  FAMILY_COMPOSER_HTML,
  escapeAttribute,
  renderHeex,
} from "./browser_room.part5";
import { ASSETS, uploadControl } from "./browser_room.part1";
import type { Page } from "./browser_room.part1";

/** Upload ids are 32 hex digits, as the server's are. */
const HEX_RADIX = 16;
const UPLOAD_ID_DIGITS = 32;
/** More one-millisecond turns than any page here needs to go quiet. */
const SETTLE_TURNS_MAX = 2000;
/** How many quiet turns in a row count as settled. */
const QUIET_TURNS = 3;

export function renderRoom(member: Member): string {
  const template = readFileSync(ROOM_TEMPLATE, "utf8").replace(
    /<ChatComponents\.composer[\s\S]*?<\/ChatComponents\.composer>/u,
    FAMILY_COMPOSER_HTML,
  );
  const html = renderHeex(
    template,
    [
      ["<Layouts.flash_group flash={@flash} />", ""],
      [
        'data-current-user-id={@current_user["userId"]}',
        `data-current-user-id="${escapeAttribute(member.id)}"`,
      ],
      [
        'aria-label={"Conversation in " <> @room.name}',
        `aria-label="Conversation in ${ROOM_NAME}"`,
      ],
      ["{@room.name}", ROOM_NAME],
    ],
    "room.html.heex",
  );
  // Served on purpose: the frozen pre-#239 client (family_chat.js at 4ee4027) reads dataset["familyChatReplyEnabled"]
  // === "true", and a browser still holding that bundle runs this markup after a reload into this revision. No code
  // in the current bundle reads the attribute.
  if (!html.includes('data-family-chat-reply-enabled="true"')) {
    throw new Error(
      "room.html.heex no longer serves the room with replies enabled",
    );
  }
  return html;
}

/**
 * The home page's log-out form, as `home.html.heex` renders it.
 * @param {Member} member - The signed-in member.
 * @returns {string} The form's HTML.
 */
export function renderLogoutForm(member: Member): string {
  const template = readFileSync(HOME_TEMPLATE, "utf8");
  const form = /<form\s+action="\/logout"[\s\S]*?<\/form>/u.exec(template);
  if (!form) {
    throw new Error("home.html.heex no longer renders a log-out form");
  }
  return renderHeex(
    form[0],
    [
      ["{get_csrf_token()}", "test-csrf-token"],
      [
        'data-current-user-id={@current_user["userId"]}',
        `data-current-user-id="${escapeAttribute(member.id)}"`,
      ],
    ],
    "home.html.heex's log-out form",
  );
}

// The frozen wire contract of two earlier revisions, captured from commit 4ee4027 (see the file's `_about`). A page
// opened with `bundle: "previous"` sends the previous bundle's documents; a rolled-back routed slot answers from the
// frozen schema.
interface FrozenDocument {
  document: string;
  variables: string[];
}

interface PreviousRevision {
  previousClient: { documents: Record<string, FrozenDocument> };
  rolledBackSlot: { schema: SchemaSnapshot };
}

export const PREVIOUS_REVISION = fromJson<PreviousRevision>(
  readFileSync(
    path.resolve(
      ASSETS,
      "../../../libs/ts-test-support/fixtures/family_chat_previous_revision.json",
    ),
    "utf8",
  ),
);

export const DESKTOP_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36";

export const IPHONE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

export function storageOf(map: Map<string, string>): {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
} {
  return {
    getItem: (key: string) => map.get(key) ?? null,
    removeItem: (key: string): void => {
      map.delete(key);
    },
    setItem: (key: string, value: string): void => {
      map.set(key, value);
    },
  };
}

export function fakeUploadFor(member: Member): {
  uploadAttachment: (file: File) => Promise<{ id: string }>;
  discardAttachment: (id: string) => Promise<void>;
} {
  return {
    async discardAttachment(id: string): Promise<void> {
      uploadControl.discards.push({ id, memberId: member.id });
    },
    async uploadAttachment(file: File): Promise<{ id: string }> {
      if (uploadControl.fail) {
        throw new TypeError("photo upload failed");
      }
      if (uploadControl.hold) {
        return new Promise((resolve, reject) => {
          uploadControl.held.push({
            complete: () => {
              uploadControl.sequence += 1;
              const id = uploadControl.sequence
                .toString(HEX_RADIX)
                .padStart(UPLOAD_ID_DIGITS, "0");
              uploadControl.uploads.push({
                id,
                memberId: member.id,
                name: file.name,
              });
              resolve({ id });
            },
            failUpload: (): void => {
              reject(new TypeError("photo upload failed"));
            },
            memberId: member.id,
            name: file.name,
          });
        });
      }
      uploadControl.sequence += 1;
      const id = uploadControl.sequence
        .toString(HEX_RADIX)
        .padStart(UPLOAD_ID_DIGITS, "0");
      uploadControl.uploads.push({ id, memberId: member.id, name: file.name });
      return { id };
    },
  };
}

/**
 * Settles every held upload at once: complete with a fresh id, or fail.
 * @param {boolean} fail - Whether the held uploads fail instead of completing.
 */
export function releaseHeldUploads(fail: boolean): void {
  const { held } = uploadControl;
  uploadControl.held = [];
  uploadControl.hold = false;
  for (const entry of held) {
    if (fail) {
      entry.failUpload();
    } else {
      entry.complete();
    }
  }
}

export function activePage(): Page {
  const page = requireWorld().active;
  if (!page) {
    throw new Error("no page is open in this scenario");
  }
  return page;
}

/**
 * Waits until nothing this page asked for is still on the wire.
 * @param {Page} [page] - The page to wait for.
 */
export async function settle(page: Page = activePage()): Promise<void> {
  const graphqlServer = requireWorld().server;
  let quietTurns = 0;
  for (let turn = 0; turn < SETTLE_TURNS_MAX; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn lets the queued work run before the next check, so the turns cannot overlap
    await new Promise((resolve) => {
      setTimeout(resolve, 1);
    });
    const busy = page.inflight - graphqlServer.heldFor(page.member.id) > 0;
    quietTurns = busy ? 0 : quietTurns + 1;
    if (quietTurns >= QUIET_TURNS) {
      return;
    }
  }
  throw new Error("the page never settled");
}

/**
 * Puts files on the page's photo input and fires its change, as a browser picker does.
 * @param {Page} page - The page whose photo input is used.
 * @param {readonly File[]} files - The files the picker returns.
 */
export async function attachFilesToDraft(
  page: Page,
  files: readonly File[],
): Promise<void> {
  const input = page.document.querySelector<HTMLInputElement>(
    '[data-role="attach-input"]',
  );
  if (!input) {
    throw new Error("the composer has no photo input");
  }
  Object.defineProperty(input, "files", {
    configurable: true,
    value: files,
  });
  input.dispatchEvent(
    asDouble<Event>(new page.window.Event("change", { bubbles: true })),
  );
  await settle(page);
}

/**
 * Who "the visitor" is for the rest of the scenario.
 * @param {Member} member - The member the scenario follows.
 */
export function useVisitor(member: Member): void {
  requireWorld().visitor = member;
}

/**
 * Another synthetic member of the family.
 * @param {string} name - The member's display name.
 * @returns {Member} The member.
 */
export function otherMember(name: string): Member {
  const current = requireWorld();
  return {
    displayName: name,
    id: `test-user-family-chat-${name.toLowerCase()}-${current.sequence}`,
  };
}

export function hasActivePage(): boolean {
  return (
    currentWorld()?.active !== null && currentWorld()?.active !== undefined
  );
}

export async function untilActive(page: Page): Promise<void> {
  if (currentWorld()?.active === page) {
    return;
  }
  await new Promise<void>((resolve) => {
    page.activationWaiters.push(resolve);
  });
}
