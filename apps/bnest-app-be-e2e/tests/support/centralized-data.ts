import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { instanceRecord, instanceRecordState } from "./instance-records";
import type { RecordKind } from "./instance-records";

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

// The parts of a stored transcript the steps compare. The values stay unknown: each step hands them to `expect`.
interface ChatState {
  thread_id: unknown;
  messages: { content: unknown }[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// The selected conversation's transcript, read from the server's stored chat state through production's record read.
// The state holds every conversation under "conversations" and names the open one in "selected_id". A state with no
// conversations, no selected entry, or no messages array fails with the user id and the missing part, so a read that
// ran before the server's write says what it lacked; it never defaults to an empty chat, which would hide a missing save.
export function readChatState(userId: string): ChatState {
  const { state } = instanceRecord("chat", userId);
  if (!isRecord(state)) {
    throw new TypeError(
      `the stored chat state of user ${userId} is not an object`,
    );
  }
  const { conversations } = state;
  if (!isRecord(conversations)) {
    throw new TypeError(
      `the stored chat state of user ${userId} has no conversations object`,
    );
  }
  const selectedId = state["selected_id"];
  const selected =
    typeof selectedId === "string" ? conversations[selectedId] : undefined;
  if (!isRecord(selected)) {
    throw new TypeError(
      `the stored chat state of user ${userId} has no selected conversation`,
    );
  }
  const { transcript } = selected;
  if (!isRecord(transcript)) {
    throw new TypeError(
      `the stored chat state of user ${userId} has no transcript for its selected conversation`,
    );
  }
  const messages: unknown = transcript["messages"];
  if (!Array.isArray(messages)) {
    throw new TypeError(
      `the stored chat state of user ${userId} has no messages array`,
    );
  }
  return {
    messages: messages.map((message: unknown) => ({
      content: isRecord(message) ? message["content"] : undefined,
    })),
    thread_id: transcript["thread_id"],
  };
}

// A canonical snapshot of one stored record, or of its absence, to compare before and after a step. The server's
// record read is the same validated read the server makes, so an equal snapshot means an unchanged record.
export function recordSnapshot(kind: RecordKind, userId: string): string {
  return JSON.stringify(instanceRecordState(kind, userId));
}

export async function setSources(
  page: Page,
  sources: Readonly<{
    chat?: string | null;
    learning?: string | null;
    theme?: string | null;
  }>,
): Promise<void> {
  await page.goto("/");
  await page.evaluate((values) => {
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
