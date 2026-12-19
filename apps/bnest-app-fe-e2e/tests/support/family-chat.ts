import { expect } from "@playwright/test";
import type { Browser, Locator, Page } from "@playwright/test";
import { login } from "./authentication";
import { promoteCompatibleCandidate } from "./routed-rollout";
import { instanceIdentities } from "./instance-identities";
import type { InstanceIdentities } from "./instance-identities";

// Support for family_chat.feature's browser-only scenarios (everything the
// frontend Vitest+Gherkin harness cannot prove without a real browser layout
// engine, accessibility tree, Cache Storage implementation, or a live Caddy
// promotion -- see each scenario's `@integration-exempt` comment in the
// feature file for its specific reason and this file's alternative-proof
// role).

export const ROOM_ROUTE = "/family-chat/ruang-keluarga";
const HTTP_OK = 200;
// The length of the tag that keeps one run's message bodies apart from another's.
const RUN_TAG_LENGTH = 8;
// How many messages overflow the room's scroll area by default.
const DEFAULT_OVERFLOW_MESSAGES = 6;
// The room renders at most 50 messages, so topping up past that leaves an older page.
const OLDER_PAGE_TARGET = 55;

/**
 * The composer's message input, by its own accessible name and nothing
 * else's. `getByLabel("Message")` used to be enough, until every rendered
 * message grew an actions control named "Actions for <sender>'s message" --
 * a substring match then resolved to fifty-odd elements and every step that
 * typed into the composer failed on strict mode rather than on anything it
 * was testing. Exact, and in one place, so the next accessible name that
 * happens to contain the word cannot repeat it.
 *
 * @param {Page} page - The page showing the room.
 * @returns {Locator} The composer's message input.
 */
export function composerInput(page: Page): Locator {
  return page.getByLabel("Message the family", { exact: true });
}

export async function openFamilyChatRoom(
  page: Page,
): Promise<InstanceIdentities> {
  const identity = instanceIdentities();
  await page.context().clearCookies();
  await login(page, identity.admin);
  await page.goto(ROOM_ROUTE);
  // The room is a plain Phoenix controller, never a LiveView (tech-doc 005),
  // so it carries no `[data-phx-main]`/`phx-connected` marker -- that pair
  // is only ever written by the LiveView JS client on a genuine `live/3`
  // route. `family_chat.js`'s own real readiness signal, set once the
  // initial message page has loaded and the composer is enabled, is this
  // route's equivalent.
  await expect(page.locator('[data-role="family-chat-room"]')).toHaveAttribute(
    "data-connection-state",
    "ready",
  );
  return identity;
}

export async function sendAsAnotherMember(
  browser: Browser,
  identity: InstanceIdentities,
  body: string,
): Promise<void> {
  const context = await browser.newContext();
  try {
    const otherPage = await context.newPage();
    await login(otherPage, identity.child);
    await otherPage.goto(ROOM_ROUTE);
    await expect(
      otherPage.locator('[data-role="family-chat-room"]'),
    ).toHaveAttribute("data-connection-state", "ready");
    await composerInput(otherPage).fill(body);
    await otherPage.getByRole("button", { name: "Send" }).click();
    // The send leaves from the outbox after it is stored, so the other
    // member's page stays open until the server has committed it; closing it
    // sooner can cancel the message before it was ever posted.
    await expect(
      otherPage.locator(
        '[data-role="family-chat-message"][data-delivery-state="committed"]',
        { hasText: body },
      ),
    ).toHaveCount(1, { timeout: 20_000 });
  } finally {
    await context.close();
  }
}

/**
 * After a promotion, the prior slot's process is still up and ready, answering directly
 * with its own revision, while the routed origin answers only with the promoted slot's:
 * no routed request reaches the prior slot.
 *
 * @param {Page} page - The page showing the room.
 * @param {Readonly<{ previousPort: number; previousRevision: string; revision: string }>} rollout - The promotion's prior port and the two revisions.
 */
async function expectPriorSlotWarmAndUnrouted(
  page: Page,
  rollout: Readonly<{
    previousPort: number;
    previousRevision: string;
    revision: string;
  }>,
): Promise<void> {
  // How many routed requests must all reach the new slot.
  const routedProbes = 5;
  const prior = await page.request.get(
    `http://127.0.0.1:${rollout.previousPort}/health/ready`,
  );
  expect(prior.status(), "the prior slot is still ready").toBe(HTTP_OK);
  expect(prior.headers()["x-bnest-revision"]).toBe(rollout.previousRevision);
  for (let attempt = 0; attempt < routedProbes; attempt += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each routed request is observed on its own, after the one before it.
    const routed = await page.request.get("/health/ready");
    expect(routed.headers()["x-bnest-revision"]).toBe(rollout.revision);
  }
}

/**
 * Drives a real Caddy promotion (`promoteCompatibleCandidate`, never a
 * LiveView route) while `page`'s own connected client has a genuine queued
 * send in flight and another member posts a genuine message concurrently --
 * the setup a real exact-once-catch-up proof needs, rather than "the room
 * still responds" (see `family-chat.steps.ts`'s "Caddy promotes a
 * replacement slot" step, which is the only caller). "ruang-keluarga" is one
 * shared fixture room across every project this suite runs sequentially, so
 * both probe bodies are made unique per run to avoid a false-positive match
 * against an earlier project's own already-committed message (the same
 * problem PR #63's offline-persistence E2E scenario hit and fixed the same
 * way).
 *
 * @param {Page} page - The first member's page.
 * @param {Browser} browser - The browser to open the second member in.
 * @param {InstanceIdentities} identity - The instance's seeded identities.
 * @param {() => Promise<void>,} [settled] - Awaited once the promotion settles, before the checks run.
 * @returns {Promise<{ catchUpProbeBody: string; draftBody: string }>} The bodies of the catch-up probe and the queued draft.
 */
export async function promoteWithConcurrentTraffic(
  page: Page,
  browser: Browser,
  identity: InstanceIdentities,
  settled?: () => Promise<void>,
): Promise<{ catchUpProbeBody: string; draftBody: string }> {
  const runTag = crypto.randomUUID().slice(0, RUN_TAG_LENGTH);
  const catchUpProbeBody = `Catch-up probe ${runTag}`;
  const draftBody = `Queued across promotion ${runTag}`;

  let interceptOwnSend = true;
  await page.route("**/api/graphql", async (routeHandle) => {
    const body = routeHandle.request().postData() ?? "";
    if (interceptOwnSend && body.includes("SendFamilyChatMessage")) {
      await routeHandle.abort("connectionfailed");
      return;
    }
    await routeHandle.continue();
  });
  await composerInput(page).fill(draftBody);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(
    page.locator("[data-role=family-chat-outbox-status]"),
  ).toContainText("Retrying");

  // Concurrent with the promotion so the probe lands around the cutover, and
  // the live subscription, not just a page load, has to survive it.
  const [rollout] = await Promise.all([
    promoteCompatibleCandidate(page, { verifyLiveView: false }),
    sendAsAnotherMember(browser, identity, catchUpProbeBody),
  ]);
  expect(rollout.revision).not.toBe(rollout.previousRevision);
  await expectPriorSlotWarmAndUnrouted(page, rollout);

  interceptOwnSend = false;
  await page.unroute("**/api/graphql");
  // The promotion's own reconnect finishes before the connection blips, so
  // the blip is not a second, overlapping reconnect; the Thens assert the rest.
  await settled?.().catch(() => null);
  // Chromium itself fires the `online` event that makes the queue eligible.
  await page.context().setOffline(true);
  await page.context().setOffline(false);

  return { catchUpProbeBody, draftBody };
}

/**
 * Posts `count` real messages directly through the GraphQL mutation
 * (bypassing the composer UI, which would be much slower per message),
 * under the same authenticated session as `page`. Waits for the rendered
 * message count to reach at least `count` before returning.
 *
 * @param {Page} page - The page showing the room.
 * @param {number} count - How many messages the room must reach.
 */
export async function seedFamilyChatMessages(
  page: Page,
  count: number,
): Promise<void> {
  const before = await page.locator("[data-role=family-chat-message]").count();
  await page.evaluate(async (messageCount) => {
    const csrfToken =
      document.querySelector<HTMLMetaElement>("meta[name='csrf-token']")
        ?.content ?? "";
    const mutation = `
      mutation SendFamilyChatMessage($roomSlug: String!, $clientMessageId: ID!, $body: String!) {
        sendFamilyChatMessage(roomSlug: $roomSlug, clientMessageId: $clientMessageId, body: $body) { id }
      }
    `;
    for (let index = 0; index < messageCount; index += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- sequential seeding keeps message order deterministic and stays under the same session as the viewer.
      await fetch("/api/graphql", {
        body: JSON.stringify({
          query: mutation,
          variables: {
            body: `Padding message ${index}`,
            clientMessageId: crypto.randomUUID(),
            roomSlug: "ruang-keluarga",
          },
        }),
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": csrfToken,
        },
        method: "POST",
      });
    }
  }, count);
  await expect
    .poll(async () => page.locator("[data-role=family-chat-message]").count())
    .toBeGreaterThanOrEqual(before + count);
}

/**
 * Produces genuine scrollable overflow in the message history so "arrives
 * away from the bottom of the scroll position" is a real, physical state
 * rather than a no-op on an empty room (where `scrollHeight === clientHeight`
 * makes every arrival trivially "near the bottom", regardless of `scrollTop`).
 * Shrinks the history viewport first so a handful of real messages reliably
 * overflow it on every browser project/viewport this feature's scenarios run
 * under, then scrolls away from the bottom.
 *
 * @param {Page} page - The page showing the room.
 * @param {unknown} [count] - How many messages to seed.
 */
export async function seedFamilyChatScrollOverflow(
  page: Page,
  count = DEFAULT_OVERFLOW_MESSAGES,
): Promise<void> {
  await page.addStyleTag({
    content:
      '[data-role="family-chat-history"] { max-height: 120px !important; }',
  });
  await seedFamilyChatMessages(page, count);
  await page
    .locator('[data-role="family-chat-history"]')
    .evaluate((element) => {
      element.scrollTop = 0;
    });
}

/**
 * The initial page load fetches at most 50 messages
 * (`FAMILY_CHAT_MESSAGES_QUERY`'s `limit`); "Load older messages" only stays
 * actionable while the server still reports `hasOlder: true`. The room is
 * one shared fixture across this whole sequential suite run, so how many
 * messages already exist here depends on which scenarios happened to run
 * first -- seeding enough to guarantee a 51st message deterministically,
 * regardless of run order, is what keeps this scenario from flaking.
 *
 * A live arrival while the room is already open renders through the
 * subscription push path (`receiveRemoteMessage`), which never touches
 * `hasOlder` -- only a fresh page load (`renderInitial`) does. So seeding
 * alone is not enough: the page must be reloaded afterward for the new,
 * now-correct `hasOlder: true` to actually take effect on the button.
 *
 * @param {Page} page - The page showing the room.
 */
export async function ensureFamilyChatHasOlderPage(page: Page): Promise<void> {
  // The rendered count is capped at 50 by the query's own `limit` regardless
  // of the real server-side total, so this always tops up to a comfortable
  // margin past 50 rather than trying to detect "already enough" from the DOM.
  const rendered = await page
    .locator("[data-role=family-chat-message]")
    .count();
  await seedFamilyChatMessages(page, Math.max(0, OLDER_PAGE_TARGET - rendered));
  await page.reload();
  await expect(page.locator('[data-role="family-chat-room"]')).toHaveAttribute(
    "data-connection-state",
    "ready",
  );
}
