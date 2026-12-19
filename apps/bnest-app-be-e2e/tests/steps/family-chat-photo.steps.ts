import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { login } from "../support/authentication";
import {
  sendFromPage,
  sentMessage,
  uploadPhotoFromPage,
} from "../support/family-chat-messages";
import { scenario, scenarioIdentity } from "../support/family-chat-state";
import {
  newestFamilyChatMessageId,
  sendFamilyChatMessage,
} from "../support/graphql";

// `family_chat_graphql.feature`'s image attachment scenarios, posted at the
// exact origin by the member the Background logged in. Photos travel through
// the real attachments endpoint before the mutation names them, the way the
// browser draft does; cross-member scenarios act from a second browser
// context, which is closed before the step ends.
//
// @scenario specs/apps/bnest/app-be/behaviours/family_chat_graphql.feature: A member sends a photo-only message with uploaded attachment ids
// @scenario specs/apps/bnest/app-be/behaviours/family_chat_graphql.feature: An empty family chat message without photos is rejected
// @scenario specs/apps/bnest/app-be/behaviours/family_chat_graphql.feature: A message naming another member's photo is rejected
// @scenario specs/apps/bnest/app-be/behaviours/family_chat_graphql.feature: A reply to a photo-only message previews as Photo

const { Given, Then, When } = createBdd();

// A real one-by-one PNG, so the server's structural check accepts it as a
// photo a decoder can open.
const PHOTO_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
  "base64",
);

When(
  "the user sends a family chat photo message with a fresh client message ID",
  async ({ page }) => {
    scenario.baselineId = await newestFamilyChatMessageId(page);
    scenario.clientMessageId = randomUUID();
    scenario.photoIds = [await uploadPhotoFromPage(page, PHOTO_BYTES)];
    await sendFromPage(
      page,
      "",
      scenario.clientMessageId,
      null,
      scenario.photoIds,
    );
  },
);

Then(
  "the response returns the committed message with {int} attachment",
  // oxlint-disable-next-line eslint/no-empty-pattern -- playwright-bdd needs a destructured fixtures parameter
  ({}, count: number) => {
    expect(sentMessage()?.attachmentIds).toHaveLength(count);
  },
);

When(
  "the user sends an empty family chat message with a fresh client message ID",
  async ({ page }) => {
    scenario.clientMessageId = randomUUID();
    await sendFromPage(page, "", scenario.clientMessageId);
  },
);

Given("another member has uploaded a photo", async ({ browser }) => {
  const other = scenarioIdentity().child;
  const otherContext = await browser.newContext();
  try {
    const otherPage = await otherContext.newPage();
    await login(otherPage, other);
    scenario.otherPhotoId = await uploadPhotoFromPage(otherPage, PHOTO_BYTES);
  } finally {
    await otherContext.close();
  }
});

When(
  "the user sends a family chat message naming that photo",
  async ({ page }) => {
    scenario.clientMessageId = randomUUID();
    await sendFromPage(
      page,
      "a photo that is not mine",
      scenario.clientMessageId,
      null,
      [scenario.otherPhotoId],
    );
  },
);

Given("another member has sent a photo-only message", async ({ browser }) => {
  const other = scenarioIdentity().child;
  const otherContext = await browser.newContext();
  try {
    const otherPage = await otherContext.newPage();
    await login(otherPage, other);
    const photoId = await uploadPhotoFromPage(otherPage, PHOTO_BYTES);
    const sent = await sendFamilyChatMessage(
      otherPage,
      otherContext.request,
      "",
      randomUUID(),
      null,
      [photoId],
    );
    expect(sent.errors, JSON.stringify(sent.errors)).toBeUndefined();
    scenario.otherPhotoMessageId = sent.data?.sendFamilyChatMessage?.id ?? "";
    expect(
      scenario.otherPhotoMessageId,
      "the photo message committed",
    ).not.toBe("");
  } finally {
    await otherContext.close();
  }
});

When(
  "the user replies to that message with a fresh client message ID",
  async ({ page }) => {
    scenario.baselineId = await newestFamilyChatMessageId(page);
    scenario.clientMessageId = randomUUID();
    await sendFromPage(
      page,
      "Lucu!",
      scenario.clientMessageId,
      scenario.otherPhotoMessageId,
    );
  },
);

Then(
  "the response returns the committed message quoting {string}",
  // oxlint-disable-next-line eslint/no-empty-pattern -- playwright-bdd needs a destructured fixtures parameter
  ({}, preview: string) => {
    expect(sentMessage()?.replyTo?.bodyPreview).toBe(preview);
  },
);
