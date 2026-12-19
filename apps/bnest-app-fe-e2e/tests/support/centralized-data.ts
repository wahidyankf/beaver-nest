import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

export const chatPayload = JSON.stringify({
  messages: [],
  model: "fixture-model",
  reasoning_effort: "medium",
  thread_id: null,
  version: 2,
});

export const learningPayload = JSON.stringify({
  correct_answers: 0,
  incorrect_answers: 0,
  learned_ids: [],
  mastered_key_ids: [],
  review_ids: [],
  review_key_ids: [],
  session: { mode: "dashboard" },
  version: 2,
});

// The browser data sources a scenario starts with. Null removes a source; an absent key leaves it as it is.
type Sources = Readonly<{
  chat?: string | null;
  learning?: string | null;
  theme?: string | null;
}>;

export async function setSources(page: Page, sources: Sources): Promise<void> {
  await page.goto("/");
  await page.evaluate((values: Sources) => {
    if (values.chat === null) {
      sessionStorage.removeItem("bnest.chat.v1");
    } else if (values.chat !== undefined) {
      sessionStorage.setItem("bnest.chat.v1", values.chat);
    }

    if (values.learning === null) {
      localStorage.removeItem("bnest.sifat-allah.v1");
    } else if (values.learning !== undefined) {
      localStorage.setItem("bnest.sifat-allah.v1", values.learning);
    }

    if (values.theme === null) {
      localStorage.removeItem("phx:theme");
    } else if (values.theme !== undefined) {
      localStorage.setItem("phx:theme", values.theme);
    }
  }, sources);
  await page.goto("/data-migration");
  await expect(
    page.getByRole("heading", { name: "Save this browser's Bnest data" }),
  ).toBeVisible();
}

export async function confirmImports(page: Page): Promise<void> {
  await page
    .getByRole("button", { name: "Preserve and verify recognized data" })
    .click();
  await expect(
    page
      .getByText(
        /accepted and verified|rejected safely|newer server data exists/u,
      )
      .first(),
  ).toBeVisible();
}
