import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { currentInstance } from "./active-instance";
import { runLiveMix } from "./routed-rollout";

// Server-side state the family chat scenarios stage or read back through the
// application's own facades: a `mix run` over this run's marked runtime and
// storage pointer, the ones the routed server uses (as
// `test-user-records.ts` does for user records). Used only where the browser
// cannot reach the state itself -- a system message has no public producer,
// and a logged-out session can no longer ask about its own push binding.

const IDENTITY_COOKIE = "_bnest_identity";
// `BnestApp.Test.RecordingPushSender` (config/test.exs) answers this host and
// never dials out, so a binding to it can never reach a real push service.
const SYNTHETIC_PUSH_HOST = "push.allowed.example.com";
// A Web Push subscription's auth secret is 16 bytes, and its p256dh key is an uncompressed 65-byte P-256 point.
const PUSH_AUTH_BYTES = 16;
const PUSH_P256DH_BYTES = 65;

// A property of a parsed JSON value, or undefined when the value is no object.
function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? Reflect.get(value, key)
    : undefined;
}

// Server user ids are random, so the guard is membership: only an account of the current test instance.
function requireTestUserId(userId: string): void {
  const { accounts } = currentInstance();
  if (!accounts.some((account) => account.userId === userId)) {
    throw new Error(
      "server state may be read only for a test user of the current instance",
    );
  }
}

function mixOutput(expression: string, marker: string): string {
  const result = runLiveMix(expression);
  if (result.status !== 0) {
    throw new Error(`mix run failed: ${result.stderr}`);
  }
  const line = result.stdout
    .split("\n")
    .find((candidate) => candidate.startsWith(`${marker}=`));
  if (line === undefined) {
    throw new Error(`mix run printed no ${marker}: ${result.stdout}`);
  }
  return line.slice(marker.length + 1);
}

async function graphql(
  page: Page,
  query: string,
  variables: Readonly<Record<string, string>>,
): Promise<unknown> {
  return page.evaluate(
    async (
      input: Readonly<{
        query: string;
        variables: Readonly<Record<string, string>>;
      }>,
    ) => {
      const response = await fetch("/api/graphql", {
        body: JSON.stringify(input),
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "x-csrf-token":
            document.querySelector<HTMLMetaElement>("meta[name='csrf-token']")
              ?.content ?? "",
        },
        method: "POST",
      });
      const body: unknown = await response.json();
      return body;
    },
    { query, variables },
  );
}

function randomKey(bytes: number): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString(
    "base64url",
  );
}

/**
 * Binds this session to a Web Push subscription through the same mutation
 * the room's own "Enable notifications" sends once the browser has
 * subscribed. The browser half cannot happen here -- headless Chromium has no
 * push service and reports the notification permission as denied -- so the
 * subscription the server receives is a synthetic one.
 *
 * @param {Page} page - The signed-in page.
 */
export async function bindPushSubscription(page: Page): Promise<void> {
  const bound = await graphql(
    page,
    `
      mutation UpsertWebPushSubscription(
        $endpoint: String!
        $p256dh: String!
        $auth: String!
      ) {
        upsertWebPushSubscription(
          endpoint: $endpoint
          p256dh: $p256dh
          auth: $auth
        ) {
          enabled
        }
      }
    `,
    {
      auth: randomKey(PUSH_AUTH_BYTES),
      endpoint: `https://${SYNTHETIC_PUSH_HOST}/${crypto.randomUUID()}`,
      p256dh: randomKey(PUSH_P256DH_BYTES),
    },
  );
  expect(
    field(field(field(bound, "data"), "upsertWebPushSubscription"), "enabled"),
  ).toBe(true);
}

/**
 * The raw session token the identity cookie carries (httpOnly).
 *
 * @param {Page} page - The signed-in page.
 * @returns {Promise<string>} The identity session token.
 */
export async function identityToken(page: Page): Promise<string> {
  const cookies = await page.context().cookies();
  const cookie = cookies.find(
    ({ name }: Readonly<{ name: string }>) => name === IDENTITY_COOKIE,
  );
  if (!cookie) {
    throw new Error("the visitor has no identity session");
  }
  return cookie.value;
}

/**
 * Whether the server still holds an active push binding for that session.
 *
 * @param {string} userId - The server id of a test user of the current instance.
 * @param {string} token - The session token.
 * @returns {boolean} Whether the server holds an active push binding for that session.
 */
export function serverPushEnabled(userId: string, token: string): boolean {
  requireTestUserId(userId);
  const expression = [
    `{:ok, binding} = BnestApp.PushNotifications.current_subscription(${JSON.stringify(userId)}, BnestApp.Identity.session_digest(${JSON.stringify(token)}))`,
    `IO.puts("push-enabled=#{binding.enabled}")`,
  ].join("; ");
  return mixOutput(expression, "push-enabled") === "true";
}

/**
 * Commits a system message the way the server's internal producers do
 * (`FamilyChat.post_system_message/3`, which no request can reach) and
 * returns its server ID.
 *
 * @param {string} body - The system message body.
 * @returns {string} The server id of the posted message.
 */
export function postSystemMessage(body: string): string {
  const producerKey = `test-e2e-system-${crypto.randomUUID()}`;
  const expression = [
    "BnestApp.FamilyChat.ensure_ready!()",
    `{:ok, message} = BnestApp.FamilyChat.post_system_message("ruang-keluarga", ${JSON.stringify(producerKey)}, ${JSON.stringify(body)})`,
    `IO.puts("system-message-id=#{message.id}")`,
  ].join("; ");
  return mixOutput(expression, "system-message-id");
}
