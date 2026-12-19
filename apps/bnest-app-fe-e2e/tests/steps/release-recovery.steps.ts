import { expect } from "@playwright/test";
import type { Browser, BrowserContext, Page, TestInfo } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { login } from "../support/authentication";
import { seedLoadIdentities } from "../support/instance-identities";
import { promoteCompatibleCandidate } from "../support/routed-rollout";

interface RecoveryClient {
  context: BrowserContext;
  draft: string;
  group: number;
  page: Page;
  route: string;
}

const { Given, Then, When } = createBdd();

// A resumed turn has streamed at least its first update and one more.
const RESUMED_UPDATE_COUNT = 2;

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Ten synthetic visitors preserve recoverable state across three groups

let recoveryClients: RecoveryClient[] = [];
let expectedRecoveryClientCount = 0;
let expectedRecoveryGroupCount = 0;

async function createRecoveryClient(
  browser: Browser,
  origin: string,
  identity: Readonly<{ password: string; username: string }>,
  index: number,
  groupCount: number,
  route: string,
): Promise<RecoveryClient> {
  const context = await browser.newContext({ baseURL: origin });
  try {
    const page = await context.newPage();
    await login(page, identity);
    await page.goto(route);
    await expect(page.locator("[data-phx-main]")).toHaveClass(/phx-connected/u);
    const draft = `Recovery draft ${index + 1}`;
    await page.getByLabel("Message").fill(draft);
    return { context, draft, group: (index % groupCount) + 1, page, route };
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function prepareRecoveryClients(
  page: Page,
  testInfo: TestInfo,
  clientCount: number,
  groupCount: number,
  route: string,
): Promise<RecoveryClient[]> {
  const browser = page.context().browser();
  if (!browser) {
    throw new Error("Browser fixture is unavailable");
  }
  const { baseURL } = testInfo.project.use;
  if (typeof baseURL !== "string") {
    throw new TypeError("The E2E project must declare a string baseURL");
  }
  if (clientCount < 1 || groupCount < 1 || groupCount > clientCount) {
    throw new RangeError(
      "Recovery clients and groups must be positive and groups cannot exceed clients",
    );
  }

  const identities = await seedLoadIdentities(clientCount);
  const clients: RecoveryClient[] = [];
  try {
    for (const [index, identity] of identities.entries()) {
      clients.push(
        // oxlint-disable-next-line eslint/no-await-in-loop -- serial login avoids saturating Argon2 while concurrency remains under test during rollout.
        await createRecoveryClient(
          browser,
          new URL(baseURL).origin,
          identity,
          index,
          groupCount,
          route,
        ),
      );
    }
    return clients;
  } catch (error) {
    await Promise.all(clients.map(async ({ context }) => context.close()));
    throw error;
  }
}

async function closeRecoveryClients(): Promise<void> {
  const clients = recoveryClients;
  recoveryClients = [];
  expectedRecoveryClientCount = 0;
  expectedRecoveryGroupCount = 0;
  await Promise.all(clients.map(async ({ context }) => context.close()));
}

Given(
  "{int} synthetic visitors across {int} recovery groups have distinct drafts on {string}",
  async (
    { page, $testInfo },
    clientCount: number,
    groupCount: number,
    route: string,
  ) => {
    recoveryClients = await prepareRecoveryClients(
      page,
      $testInfo,
      clientCount,
      groupCount,
      route,
    );
    expectedRecoveryClientCount = clientCount;
    expectedRecoveryGroupCount = groupCount;
  },
);

When("every recovery-group visitor reconnects after a deployment", async () => {
  try {
    const observer = recoveryClients[0]?.page;
    if (!observer) {
      throw new Error("recovery clients were not prepared");
    }
    const rollout = await promoteCompatibleCandidate(observer);
    expect(rollout.revision).not.toBe(rollout.previousRevision);
    await Promise.all(
      recoveryClients.map(async ({ page: clientPage }) =>
        expect(clientPage.locator("[data-phx-main]")).toHaveClass(
          /phx-connected/u,
        ),
      ),
    );
  } catch (error) {
    await closeRecoveryClients();
    throw error;
  }
});

Then(
  "every recovery-group visitor keeps its route and draft",
  async ({ page: _page }) => {
    try {
      expect(recoveryClients).toHaveLength(expectedRecoveryClientCount);
      expect(new Set(recoveryClients.map(({ group }) => group)).size).toBe(
        expectedRecoveryGroupCount,
      );
      await Promise.all(
        recoveryClients.flatMap((client) => [
          expect(client.page).toHaveURL((url) => url.pathname === client.route),
          expect(client.page.getByLabel("Message")).toHaveValue(client.draft),
        ]),
      );
    } finally {
      await closeRecoveryClients();
    }
  },
);

Then(
  "the in-progress turn resumes once or fails safely without duplication",
  async ({ page }) => {
    const response = page.locator("[data-role=assistant-message]").last();
    const alert = page.getByRole("alert");
    const fallbackMessage =
      "The previous response was interrupted. Your transcript is preserved; send a new message to continue.";

    await expect
      .poll(async () => {
        if ((await alert.count()) === 1) {
          const alertText = await alert.textContent();
          if (alertText?.trim() === fallbackMessage) {
            return "failed-safely";
          }
        }

        const completed =
          (await response.getAttribute("data-streaming")) === "false";
        const updateCount = Number(
          await response.getAttribute("data-update-count"),
        );
        return completed && updateCount >= RESUMED_UPDATE_COUNT
          ? "resumed"
          : "pending";
      })
      .toMatch(/^(?:failed-safely|resumed)$/u);

    await expect(
      page.locator("[data-role=user-message]", {
        hasText: "Resume after deployment",
      }),
    ).toHaveCount(1);
  },
);
