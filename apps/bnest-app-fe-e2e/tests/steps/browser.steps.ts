import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { saveChatOnExitedCodexThread } from "../support/codex-chat-transcript";
import { promoteCompatibleCandidate } from "../support/routed-rollout";
import { instanceIdentities } from "../support/instance-identities";
import {
  clearCodexChat,
  expectComposerLocked,
  openOptionsIfCollapsed,
} from "../support/chat-ui-steps";

// The primary route and the browser contexts are restored in lifecycle.steps.ts's After hook. The install-as-an-app
// scenario lives in browser-install.steps.ts.
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor continues one page-scoped conversation
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor changes the model or the reasoning effort within one Codex conversation
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor sees an alert when Codex cannot take or finish a message
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: An automatic LiveView reconnect preserves a completed user-owned conversation and Codex session
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: An automatic LiveView reconnect safely restores a persisted in-progress user-owned turn
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor clears the chat and starts a new conversation
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The home page offers a Start chatting link
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor returns home through the Beaver Nest brand
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor cannot send an empty message
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor cannot overlap Codex turns
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor sends a message with Shift+Enter
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A visitor reaches Ruang Keluarga from either family chat address
const { Then, When } = createBdd();

// Alignment is judged between controls, so at least two must be on screen.
const MIN_ALIGNED_CONTROLS = 2;
// A response that streams is updated more than once.
const MIN_INCREMENTAL_UPDATES = 2;
const RESPONSES_AFTER_FOLLOW_UP = 2;

When("a visitor opens {string}", async ({ page }, route: string) => {
  await page.goto(route);
});

Then("the page displays the Beaver Nest logo", async ({ page }) => {
  await expect(page.getByAltText("Beaver Nest logo")).toBeVisible();
});

Then(
  "the page displays the heading {string}",
  async ({ page }, heading: string) => {
    await expect(
      page.getByRole("heading", { exact: true, name: heading }),
    ).toBeVisible();
  },
);

Then("the page displays the text {string}", async ({ page }, text: string) => {
  await expect(page.getByText(text, { exact: true })).toBeVisible();
});

Then(
  "the page offers the {string} link to {string}",
  async ({ page }, label: string, path: string) => {
    await expect(page.getByRole("link", { name: label })).toHaveAttribute(
      "href",
      path,
    );
  },
);

When("the visitor follows the Beaver Nest home link", async ({ page }) => {
  const homeLink = page.getByRole("link", { name: "Beaver Nest home" });
  await expect(homeLink).toHaveAttribute("href", "/");
  await homeLink.click();
  await expect(page).toHaveURL(/\/$/u);
});

Then("the conversation is empty", async ({ page }) => {
  await expect(page.locator("[data-role=message]")).toHaveCount(0);
});

Then("the message composer is available", async ({ page }) => {
  await expect(page.getByLabel("Message")).toBeEnabled();
  await expect(page.locator(".send-button")).toBeEnabled();
});

Then("the message composer is unavailable", async ({ page }) => {
  await expectComposerLocked(page.getByLabel("Message"));
  await expect(page.locator(".send-button")).toBeDisabled();
});

Then("the clear chat control is available", async ({ page }) => {
  // On a phone Clear chat sits in the Options panel, which the visitor opens first. On a wide screen there is no toggle.
  await openOptionsIfCollapsed(page);
  await expect(page.getByRole("button", { name: "Clear chat" })).toBeEnabled();
});

Then("the chat controls do not overlap", async ({ page }) => {
  await expect(page.locator("[data-phx-main]")).toHaveClass(/phx-connected/u);

  // Every control a visitor can see in the header and its options panel: the access state, the Options button where
  // it is shown, and the panel's visible controls (the panel is inline on a wide screen, and a popover on a phone).
  // The model and effort selectors are not rendered for a child, so the count is measured, not fixed.
  const controls = page.locator(
    ".chat-controls > .chat-access:visible, .chat-controls > .chat-options-toggle:visible, .chat-actions button:visible, .chat-actions select:visible",
  );
  const rectangles = await controls.evaluateAll((elements) =>
    elements.map((element) => {
      const { bottom, height, left, right, top, width } =
        element.getBoundingClientRect();
      return { bottom, height, left, right, top, width };
    }),
  );

  expect(rectangles.length).toBeGreaterThanOrEqual(MIN_ALIGNED_CONTROLS);

  for (const rectangle of rectangles) {
    expect(rectangle.width).toBeGreaterThan(0);
    expect(rectangle.height).toBeGreaterThan(0);
  }

  for (let index = 0; index < rectangles.length; index += 1) {
    for (let other = index + 1; other < rectangles.length; other += 1) {
      const first = rectangles[index];
      const second = rectangles[other];

      if (!first || !second) {
        throw new Error("Expected chat control rectangles to be present");
      }

      const overlap =
        first.left < second.right &&
        first.right > second.left &&
        first.top < second.bottom &&
        first.bottom > second.top;

      expect(overlap).toBe(false);
    }
  }
});

When("the visitor attempts to send an empty message", async ({ page }) => {
  await expect(page.locator("[data-phx-main]")).toHaveClass(/phx-connected/u);
  await page.getByLabel("Message").fill("   ");
  await page.locator(".send-button").click();
});

When("the visitor sends {string}", async ({ page }, message: string) => {
  await expect(page.locator("[data-phx-main]")).toHaveClass(/phx-connected/u);
  await page.getByLabel("Message").fill(message);
  await page.getByRole("button", { name: "Send" }).click();
});

When(
  "the visitor submits {string} with Shift+Enter",
  async ({ page }, message: string) => {
    await expect(page.locator("[data-phx-main]")).toHaveClass(/phx-connected/u);
    const composer = page.getByLabel("Message");
    await composer.fill(message);
    await composer.press("Shift+Enter");
  },
);

When(
  "the visitor attempts to send {string} before Codex finishes",
  async ({ page }, message: string) => {
    const composer = page.getByLabel("Message");
    const sendButton = page.locator(".send-button");

    await expectComposerLocked(composer);
    await expect(sendButton).toBeDisabled();
    await composer.fill(message, { force: true });
    await sendButton.click({ force: true });
  },
);

Then(
  "the conversation displays the visitor message {string}",
  async ({ page }, message: string) => {
    await expect(
      page.locator("[data-role=user-message]", { hasText: message }),
    ).toBeVisible();
  },
);

Then(
  "the conversation does not display the visitor message {string}",
  async ({ page }, message: string) => {
    await expect(
      page.locator("[data-role=user-message]", { hasText: message }),
    ).toHaveCount(0);
  },
);

Then("a Codex response appears incrementally", async ({ page }) => {
  const response = page.locator("[data-role=assistant-message]").last();
  await expect(response).toHaveAttribute("data-streaming", "false");
  await expect
    .poll(async () => Number(await response.getAttribute("data-update-count")))
    .toBeGreaterThanOrEqual(MIN_INCREMENTAL_UPDATES);
});

Then("the conversation displays a second Codex response", async ({ page }) => {
  await expect(page.locator("[data-role=assistant-message]")).toHaveCount(
    RESPONSES_AFTER_FOLLOW_UP,
  );
});

Then(
  "the conversation displays one completed Codex response",
  async ({ page }) => {
    await expect(
      page.locator("[data-role=assistant-message][data-streaming=false]"),
    ).toHaveCount(1);
  },
);

// The admin's Codex session must be one whose runner has gone away: their
// saved chat resumes the fixture thread whose runner exits at once, the page
// opens over it, and the runner's exit is shown before the visitor sends.
When(
  "Codex rejects the visitor message {string}",
  async ({ page }, message: string) => {
    await saveChatOnExitedCodexThread(instanceIdentities().admin.username);
    await page.reload();
    await expect(page.locator("[data-phx-main]")).toHaveClass(/phx-connected/u);
    await expect(page.getByRole("alert")).toHaveText(
      /^Codex runner exited with status \d+\.$/u,
    );
    await page.getByLabel("Message").fill(message);
    await page.locator(".send-button").click();
  },
);

When(
  "Codex fails the visitor message {string} with the error {string}",
  async ({ page }, message: string, error: string) => {
    await expect(page.locator("[data-phx-main]")).toHaveClass(/phx-connected/u);
    await page.getByLabel("Message").fill(message);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByRole("alert")).toHaveText(error);
  },
);

When(
  "the visitor types {string} without sending",
  async ({ page }, draft: string) => {
    await page.getByLabel("Message").fill(draft);
  },
);

Then(
  "the message composer contains {string}",
  async ({ page }, draft: string) => {
    await expect(page.getByLabel("Message")).toHaveValue(draft);
  },
);

Then("the current route is {string}", async ({ page }, route: string) => {
  await expect(page).toHaveURL(
    new RegExp(`${route.replaceAll("/", String.raw`\/`)}$`, "u"),
  );
});

Then(
  "the page displays the alert {string}",
  async ({ page }, message: string) => {
    await expect(page.getByRole("alert")).toHaveText(message);
  },
);

When("the visitor reconnects after a deployment", async ({ page }) => {
  const rollout = await promoteCompatibleCandidate(page);
  expect(rollout.revision).not.toBe(rollout.previousRevision);
});

When("the visitor reloads the page", async ({ page }) => page.reload());

When("the visitor clears the chat", async ({ page }) => {
  await clearCodexChat(page);
});
