import { expect } from "@playwright/test";
import type { Locator, Page, Request } from "@playwright/test";
import { composerInput } from "./family-chat";
import { MESSAGE, messageById } from "./family-chat-gestures";

// Support for family_chat.feature's delivery scenarios -- send status,
// retries, the per-room queue, resume, and the queue's lifetime across a
// session. Everything observed here is the real room talking to the real
// server: what the browser sent (`sendAttempts`), what the room shows, and
// what the browser's own IndexedDB holds. The only thing a scenario changes
// is the network between them (`interfereWithSends`), the way a flaky
// connection would.

export const OUTBOX_STATUS = "[data-role=family-chat-outbox-status]";
const SEND_OPERATION = "SendFamilyChatMessage";

export interface SendAttempt {
  at: number;
  clientMessageId: string;
  body: string;
  replyToMessageId: string | null;
  committedId: string;
  errorCode: string;
  failed: boolean;
}

/**
 * The message the current scenario is following. A module-level object so
 * every step file advances the same one (an imported `let` is read-only).
 */
export const delivery = { body: "", clientMessageId: "" };

const logs = new WeakMap<Page, SendAttempt[]>();

// A property of a parsed JSON value, or undefined when the value is no object.
function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? Reflect.get(value, key)
    : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A GraphQL variable as text. Variables are JSON values, so a scalar is shown as String shows it.
function variableText(value: unknown): string {
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    value === null
  ) {
    return String(value);
  }
  return JSON.stringify(value);
}

function sendVariables(request: Request): Record<string, unknown> | null {
  const postData = request.postData() ?? "";
  if (!postData.includes(SEND_OPERATION)) {
    return null;
  }
  const variables = field(JSON.parse(postData), "variables");
  return isRecord(variables) ? variables : {};
}

// The attempt a request makes, or null when it is not a send.
function attemptOf(request: Request): SendAttempt | null {
  const variables = sendVariables(request);
  if (!variables) {
    return null;
  }
  return {
    at: Date.now(),
    body: variableText(variables["body"] ?? ""),
    clientMessageId: variableText(variables["clientMessageId"] ?? ""),
    committedId: "",
    errorCode: "",
    failed: false,
    replyToMessageId:
      variables["replyToMessageId"] === undefined
        ? null
        : variableText(variables["replyToMessageId"]),
  };
}

/**
 * Every `SendFamilyChatMessage` request this page makes from now on, with
 * the server's answer to each. Attached once per page; later calls return
 * the same live log.
 *
 * @param {Page} page - The page whose sends are logged.
 * @returns {SendAttempt[]} The live log of send attempts.
 */
export function sendAttempts(page: Page): SendAttempt[] {
  const existing = logs.get(page);
  if (existing) {
    return existing;
  }
  const attempts: SendAttempt[] = [];
  const byRequest = new Map<Request, SendAttempt>();
  logs.set(page, attempts);
  page.on("request", (request) => {
    const attempt = attemptOf(request);
    if (attempt) {
      attempts.push(attempt);
      byRequest.set(request, attempt);
    }
  });
  page.on("requestfailed", (request) => {
    const attempt = byRequest.get(request);
    if (attempt) {
      attempt.failed = true;
    }
  });
  page.on("response", async (response) => {
    const attempt = byRequest.get(response.request());
    if (!attempt) {
      return;
    }
    const payload: unknown = await response.json().catch(() => ({}));
    const id = field(
      field(field(payload, "data"), "sendFamilyChatMessage"),
      "id",
    );
    const errors = field(payload, "errors");
    const code = Array.isArray(errors)
      ? field(field(errors[0], "extensions"), "code")
      : undefined;
    attempt.committedId = typeof id === "string" ? id : "";
    attempt.errorCode = typeof code === "string" ? code : "";
  });
  return attempts;
}

export function attemptsFor(page: Page, body: string): SendAttempt[] {
  return sendAttempts(page).filter(
    (attempt: Readonly<SendAttempt>) => attempt.body === body,
  );
}

export type SendInterference = "abort" | "reject" | "hold" | number;

/**
 * Puts the network between this page and the server into one of the states
 * a member meets: a send that never connects (`abort`), one that reaches the
 * server carrying a blank body the server itself refuses (`reject`), one
 * that is still in flight (`hold`, until the page closes), or one that is
 * merely slow (a delay in milliseconds). Every other request passes.
 *
 * @param {Page} page - The page whose sends are interfered with.
 * @param {SendInterference} mode - The network state to put the sends in.
 */
export async function interfereWithSends(
  page: Page,
  mode: SendInterference,
): Promise<void> {
  sendAttempts(page);
  const closed = new Promise<void>((resolve) => {
    page.once("close", () => {
      resolve();
    });
  });
  await page.route("**/api/graphql", async (route) => {
    const variables = sendVariables(route.request());
    if (!variables) {
      await route.fallback();
      return;
    }
    if (mode === "abort") {
      await route.abort("connectionfailed");
      return;
    }
    if (mode === "reject") {
      const payload: unknown = JSON.parse(route.request().postData() ?? "{}");
      const blanked = isRecord(payload)
        ? { ...payload, variables: { ...variables, body: "   " } }
        : payload;
      await route.continue({ postData: JSON.stringify(blanked) });
      return;
    }
    if (mode === "hold") {
      await closed;
      return;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, mode);
    });
    await route.fallback();
  });
}

export async function stopInterfering(page: Page): Promise<void> {
  await page.unroute("**/api/graphql");
}

/**
 * Types `body` and presses Send, the way the member does.
 *
 * @param {Page} page - The page showing the room.
 * @param {string} body - The message body.
 */
export async function sendThroughComposer(
  page: Page,
  body: string,
): Promise<void> {
  sendAttempts(page);
  delivery.body = body;
  await composerInput(page).fill(body);
  await page.getByRole("button", { name: "Send" }).click();
}

export function pendingRow(page: Page, body: string): Locator {
  return page
    .locator(`${MESSAGE}:not([data-delivery-state="committed"])`)
    .filter({ hasText: body });
}

/**
 * The pending row's own key, which is its client message ID.
 *
 * @param {Page} page - The page showing the room.
 * @param {string} body - The body of the pending message.
 * @returns {Promise<string>} The pending row's client message id.
 */
export async function pendingRowId(page: Page, body: string): Promise<string> {
  const row = pendingRow(page, body);
  await expect(row).toHaveCount(1, { timeout: 10_000 });
  return (await row.getAttribute("data-message-id")) ?? "";
}

/**
 * Sent, judged by the server rather than by the indicator going quiet: the
 * server answered one of this message's sends with a committed ID, and the
 * room shows exactly one committed message under that ID.
 *
 * @param {Page} page - The page showing the room.
 * @param {string} body - The body of the message.
 * @returns {Promise<string>} The committed server id.
 */
export async function expectCommitted(
  page: Page,
  body: string,
): Promise<string> {
  await expect(page.locator(OUTBOX_STATUS)).toHaveText("", { timeout: 20_000 });
  await expect
    .poll(
      () =>
        attemptsFor(page, body).find(
          (attempt: Readonly<SendAttempt>) => attempt.committedId !== "",
        )?.committedId ?? "",
      { timeout: 20_000 },
    )
    .not.toBe("");
  const committedId =
    attemptsFor(page, body).find(
      (attempt: Readonly<SendAttempt>) => attempt.committedId !== "",
    )?.committedId ?? "";
  const row = messageById(page, committedId);
  await expect(row).toHaveCount(1, { timeout: 10_000 });
  await expect(row).toHaveAttribute("data-delivery-state", "committed");
  await expect(row).toContainText(body);
  await expect(pendingRow(page, body)).toHaveCount(0);
  return committedId;
}

/**
 * The status the message's own row shows. The room-wide indicator only
 * announces transitions after a send's first answer, so the row -- which is
 * rendered with the status the queue gave it -- is where "Sending" and
 * "Waiting for connection" are visible at all.
 *
 * @param {Page} page - The page showing the room.
 * @param {string} body - The body of the pending message.
 * @param {string} status - The status the row must show.
 */
export async function expectRowStatus(
  page: Page,
  body: string,
  status: string,
): Promise<void> {
  const row = pendingRow(page, body);
  await expect(row).toHaveCount(1, { timeout: 15_000 });
  await expect(row).toHaveAttribute("data-delivery-state", status, {
    timeout: 15_000,
  });
  await expect(
    row.locator("[data-role=family-chat-message-status]"),
  ).toHaveText(status);
}

export async function expectOutboxStatus(
  page: Page,
  status: string,
): Promise<void> {
  if (status === "Sent") {
    await expectCommitted(page, delivery.body);
    return;
  }
  await expectRowStatus(page, delivery.body, status);
}
