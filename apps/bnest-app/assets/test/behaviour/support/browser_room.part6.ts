import { asDouble, fromJson } from "../../support/boundary";
// The browser the frontend Gherkin scenarios of
// specs/apps/bnest/app-fe/behaviours/family_chat.feature run in.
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
import { type Member, type SchemaSnapshot } from "../../support/graphql_server";
import {
  HOME_TEMPLATE,
  ROOM_NAME,
  ROOM_TEMPLATE,
  requireWorld,
  world,
} from "./browser_room.part3";
import {
  FAMILY_COMPOSER_HTML,
  escapeAttribute,
  renderHeex,
} from "./browser_room.part5";
import { ASSETS, type Page, uploadControl } from "./browser_room.part1";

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

/** The home page's log-out form, as `home.html.heex` renders it. */
export function renderLogoutForm(member: Member): string {
  const template = readFileSync(HOME_TEMPLATE, "utf8");
  const form = /<form\s+action="\/logout"[\s\S]*?<\/form>/u.exec(template);
  if (!form) throw new Error("home.html.heex no longer renders a log-out form");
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
    path.resolve(ASSETS, "test/support/family_chat_previous_revision.json"),
    "utf8",
  ),
);

export const DESKTOP_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36";

export const IPHONE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

export function storageOf(map: Map<string, string>): {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => undefined;
  removeItem: (key: string) => undefined;
} {
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

export function fakeUploadFor(member: Member): {
  uploadAttachment: (file: File) => Promise<{ id: string }>;
  discardAttachment: (id: string) => Promise<void>;
} {
  return {
    uploadAttachment(file: File): Promise<{ id: string }> {
      if (uploadControl.fail)
        return Promise.reject(new TypeError("photo upload failed"));
      if (uploadControl.hold) {
        return new Promise((resolve, reject) => {
          uploadControl.held.push({
            memberId: member.id,
            name: file.name,
            complete: () => {
              uploadControl.sequence += 1;
              const id = uploadControl.sequence.toString(16).padStart(32, "0");
              uploadControl.uploads.push({
                memberId: member.id,
                name: file.name,
                id,
              });
              resolve({ id });
            },
            failUpload: () => reject(new TypeError("photo upload failed")),
          });
        });
      }
      uploadControl.sequence += 1;
      const id = uploadControl.sequence.toString(16).padStart(32, "0");
      uploadControl.uploads.push({ memberId: member.id, name: file.name, id });
      return Promise.resolve({ id });
    },
    discardAttachment(id: string): Promise<void> {
      uploadControl.discards.push({ memberId: member.id, id });
      return Promise.resolve();
    },
  };
}

/** Settles every held upload at once: complete with a fresh id, or fail. */
export function releaseHeldUploads(fail: boolean): void {
  const held = uploadControl.held;
  uploadControl.held = [];
  uploadControl.hold = false;
  for (const entry of held) {
    if (fail) entry.failUpload();
    else entry.complete();
  }
}

/** Puts files on the page's photo input and fires its change, as a browser picker does. */
export async function attachFilesToDraft(
  page: Page,
  files: File[],
): Promise<void> {
  const input = page.document.querySelector<HTMLInputElement>(
    '[data-role="attach-input"]',
  );
  if (!input) throw new Error("the composer has no photo input");
  Object.defineProperty(input, "files", {
    configurable: true,
    value: files,
  });
  input.dispatchEvent(
    asDouble<Event>(new page.window.Event("change", { bubbles: true })),
  );
  await settle(page);
}

/** Who "the visitor" is for the rest of the scenario. */
export function useVisitor(member: Member): void {
  requireWorld().visitor = member;
}

/** Another synthetic member of the family. */
export function otherMember(name: string): Member {
  const current = requireWorld();
  return {
    id: `test-user-family-chat-${name.toLowerCase()}-${current.sequence}`,
    displayName: name,
  };
}

export function activePage(): Page {
  const page = requireWorld().active;
  if (!page) throw new Error("no page is open in this scenario");
  return page;
}

export function hasActivePage(): boolean {
  return world?.active !== null && world?.active !== undefined;
}

export function untilActive(page: Page): Promise<void> {
  if (world?.active === page) return Promise.resolve();
  return new Promise((resolve) => {
    page.activationWaiters.push(resolve);
  });
}

/** Waits until nothing this page asked for is still on the wire. */
export async function settle(page: Page = activePage()): Promise<void> {
  const graphqlServer = requireWorld().server;
  let quietTurns = 0;
  for (let turn = 0; turn < 2000; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn lets the queued work run before the next check, so the turns cannot overlap
    await new Promise((resolve) => {
      setTimeout(resolve, 1);
    });
    const busy = page.inflight - graphqlServer.heldFor(page.member.id) > 0;
    quietTurns = busy ? 0 : quietTurns + 1;
    if (quietTurns >= 3) return;
  }
  throw new Error("the page never settled");
}
