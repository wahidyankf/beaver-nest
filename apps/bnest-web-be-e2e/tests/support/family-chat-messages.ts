// Sends and read-backs the family chat GraphQL step files share. Every send
// is the member's own mutation from the page's session; every read-back is a
// fresh `familyChatMessages` query, never a value a step kept.

import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { requireResponse, scenario } from "./family-chat-state";
import {
  decodedResponse,
  pageNodes,
  queryFamilyChatMessages,
  readCsrfToken,
  sendFamilyChatMessage,
  sendFamilyChatMessageResultOf,
} from "./graphql";
import type { FamilyChatMessage } from "./graphql";
import { isRecord } from "../../../../libs/ts-test-support/src/e2e/json-object.mts";

const HTTP_CREATED = 201;

/**
 * Sends from the page's session; the envelope becomes the scenario's response.
 *
 * @param {Page} page - The page whose session sends.
 * @param {string} body - The message body.
 * @param {string} clientMessageId - The client message ID that makes the send idempotent.
 * @param {string | null} replyToMessageId - The ID of the message this one replies to, or null.
 * @param {string[] | null} attachmentIds - The stored photo IDs the message carries, or null.
 * @returns {Promise<FamilyChatMessage | null>} The committed message, or null when the server refused the send.
 */
export async function sendFromPage(
  page: Page,
  body: string,
  clientMessageId: string,
  replyToMessageId: string | null = null,
  attachmentIds: readonly string[] | null = null,
): Promise<FamilyChatMessage | null> {
  const response = await sendFamilyChatMessage(
    page,
    page.context().request,
    body,
    clientMessageId,
    replyToMessageId,
    attachmentIds,
  );
  scenario.response = response;
  return response.data?.sendFamilyChatMessage ?? null;
}

/**
 * Sends a message a Given needs committed, and returns its server ID.
 *
 * @param {Page} page - The page whose session sends.
 * @param {string} body - The message body.
 * @param {string | null} replyToMessageId - The ID of the message this one replies to, or null.
 * @returns {Promise<string>} The committed message's server ID.
 */
export async function commitFromPage(
  page: Page,
  body: string,
  replyToMessageId: string | null = null,
): Promise<string> {
  const message = await sendFromPage(
    page,
    body,
    randomUUID(),
    replyToMessageId,
  );
  expect(message, JSON.stringify(requireResponse().errors)).not.toBeNull();
  return message?.id ?? "";
}

/**
 * Stores one photo through the real attachments endpoint in the page's
 * session and returns its id. The draft never touches the browser here: the
 * endpoint takes the multipart body a real photo input would send.
 *
 * @param {Page} page - The page whose session uploads.
 * @param {Buffer} bytes - The PNG bytes to upload.
 * @returns {Promise<string>} The stored photo's ID.
 */
export async function uploadPhotoFromPage(
  page: Page,
  bytes: Buffer,
): Promise<string> {
  const csrfToken = await readCsrfToken(page);
  const response = await page
    .context()
    .request.post("/family-chat/attachments", {
      headers: { "x-csrf-token": csrfToken },
      multipart: {
        photo: {
          buffer: bytes,
          mimeType: "image/png",
          name: "family-photo.png",
        },
      },
    });
  expect(response.status(), "the photo stored").toBe(HTTP_CREATED);
  const stored: unknown = await response.json();
  const id = isRecord(stored) ? stored["id"] : undefined;
  const contentType = isRecord(stored) ? stored["content_type"] : undefined;
  expect(id, "the stored photo has an id").toBeTruthy();
  expect(contentType, "the stored photo is a PNG").toBe("image/png");
  return typeof id === "string" || typeof id === "number" ? String(id) : "";
}

/**
 * The message the scenario's last send answered, or null for a refusal.
 *
 * @returns {FamilyChatMessage | null} The sent message, or null for a refusal.
 */
export function sentMessage(): FamilyChatMessage | null {
  const response = decodedResponse(
    requireResponse(),
    sendFamilyChatMessageResultOf,
  );
  return response.data?.sendFamilyChatMessage ?? null;
}

/**
 * Every message the room committed after the scenario's recorded baseline.
 *
 * @param {Page} page - The page whose session queries the room.
 * @returns {Promise<readonly FamilyChatMessage[]>} The messages committed after the baseline, oldest first.
 */
export async function sinceBaseline(
  page: Page,
): Promise<readonly FamilyChatMessage[]> {
  expect(scenario.baselineId, "a step recorded the baseline").not.toBe("");
  return pageNodes(
    await queryFamilyChatMessages(page, page.context().request, {
      afterId: scenario.baselineId,
    }),
  );
}
