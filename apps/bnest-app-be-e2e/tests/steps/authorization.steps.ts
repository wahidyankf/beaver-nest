import { expect } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { currentInstance } from "../support/active-instance.mts";
import { login, loginRefused } from "../support/authentication";
import {
  currentIdentities,
  rolesFor,
  userIdFor,
} from "../support/instance-identities";
import { instanceRecord } from "../support/instance-records";
import { csrfToken, putTheme } from "../support/theme-preference";
import { testUsername } from "../support/test-instance-lifecycle.mts";

const HTTP_NO_CONTENT = 204;
const HTTP_NOT_FOUND = 404;

const { Given, Then, When } = createBdd();

// @scenario specs/apps/bnest/app-be/behaviours/authentication.feature: A multi-role user receives only approved capabilities
// @scenario specs/apps/bnest/app-be/behaviours/authentication.feature: One authenticated user cannot change another user's data

let secondUserContext: BrowserContext | undefined;
let crossUserResponses: { writeStatus: number } | undefined;

// The seeded admin whose stored roles are exactly the two the scenario names.
Given(
  "an approved user has the roles {string} and {string}",
  async ({ page }, firstRole: string, secondRole: string) => {
    const identity = currentIdentities();
    expect(rolesFor(identity.admin.username)).toEqual(
      [firstRole, secondRole].toSorted(),
    );
    await login(page, identity.admin);
  },
);

When("Bnest authorizes that user's own data operation", async ({ page }) => {
  await page.goto("/chat");
});

Then("the operation is allowed", async ({ page }) => {
  await expect(
    page.getByRole("heading", { name: "Beaver Nest" }),
  ).toBeVisible();
  await expect(page.getByLabel("Message")).toBeEnabled();
});

// Creating accounts after setup is an administration operation no role is approved for. The user's own session
// submits it to the account-creation endpoint with a valid CSRF token; Bnest refuses it, and the account it tried
// to create cannot log in afterwards.
Then("an out-of-scope administration operation is denied", async ({ page }) => {
  const forged = {
    password: "Synthetic forged password 1!",
    username: testUsername("forged", currentInstance().instanceId),
  };
  await page.goto("/");
  const response = await page.request.post("/setup", {
    form: {
      "accounts[0][password]": forged.password,
      "accounts[0][roles][]": "admin",
      "accounts[0][username]": forged.username,
    },
    headers: { "x-csrf-token": await csrfToken(page) },
  });
  expect(response.status()).toBe(HTTP_NOT_FOUND);
  const browser = page.context().browser();
  if (!browser) {
    throw new Error("Browser fixture is unavailable");
  }
  await loginRefused(browser, new URL(page.url()).origin, forged);
});

async function saveTheme(
  page: Page,
  theme: string,
  owner: string,
): Promise<void> {
  await page.goto("/");
  expect(await putTheme(page, theme)).toBe(HTTP_NO_CONTENT);
  expect(instanceRecord("theme", owner)["theme"]).toBe(theme);
}

function childId(): string {
  return userIdFor(currentIdentities().child.username);
}

function adminId(): string {
  return userIdFor(currentIdentities().admin.username);
}

// The child stores a dark theme through their own session; the administrator stores a dark one too, so the write below
// (light) changes each record it could reach. No page shows the
// theme any more (ADR 005), so each write is answered 204 by PUT /preferences/theme and read back from the test
// instance's record.
Given("two approved users own separate Bnest data", async ({ page }) => {
  const identity = currentIdentities();
  const browser = page.context().browser();
  if (!browser) {
    throw new Error("Browser fixture is unavailable");
  }
  await login(page, identity.admin);
  secondUserContext = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  const secondUserPage = await secondUserContext.newPage();
  await login(secondUserPage, identity.child);
  await saveTheme(secondUserPage, "dark", childId());
  await saveTheme(page, "dark", adminId());
});

// The administrator names the child as the owner of a write. The write is a theme PUT that carries the child's id as an
// owner field.
When(
  "the first user attempts the second user's data operation",
  async ({ page }) => {
    const owner = childId();
    await page.goto("/");
    const writeStatus = await putTheme(page, "light", {
      owner,
      user_id: owner,
    });
    crossUserResponses = { writeStatus };
  },
);

// The server takes the owner from the session, never from the request. The write answers 204 and changes only the
// administrator's own record: it becomes light, and the child's stored theme stays dark.
Then("Bnest keeps the second user's data unchanged", async () => {
  if (!secondUserContext || !crossUserResponses) {
    throw new Error("The second user's session was not opened");
  }
  expect(crossUserResponses.writeStatus).toBe(HTTP_NO_CONTENT);
  expect(instanceRecord("theme", childId())["theme"]).toBe("dark");
  expect(instanceRecord("theme", adminId())["theme"]).toBe("light");
  await secondUserContext.close();
  secondUserContext = undefined;
  crossUserResponses = undefined;
});
