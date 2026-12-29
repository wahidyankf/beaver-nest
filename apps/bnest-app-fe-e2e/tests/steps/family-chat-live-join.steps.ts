import { expect } from "@playwright/test";
import type { Browser, Locator, Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import {
  composerInput,
  openFamilyChatRoom,
  ROOM_ROUTE,
  seedFamilyChatMessages,
} from "../support/family-chat";
import { postAsAnotherMember } from "../support/family-chat-seeding";
import {
  readDownToNewest,
  rememberReadPosition,
  renderedMessageIds,
  RESUME_MESSAGE_PAGE_SIZE,
  waitForRoomReady,
} from "../support/family-chat-resume";
import { installJoinGate } from "../support/family-chat-join-gate";
import type { JoinGate } from "../support/family-chat-join-gate";
import type { InstanceIdentities } from "../support/instance-identities";

// The browser half of family_chat.feature's "Live join before the room is ready" rule. The room's live socket and its
// catch-up requests are routed through Playwright, so a scenario holds, fails or cancels a live join exactly where the
// scenario says, while the room runs as it does in production. The unit and integration bindings prove the same
// behaviour at their own layers.

const { Given, Then, When } = createBdd();

// Messages beyond one page, so a resumed window is short of the newest message.
const UNREAD_EXTRA = 5;
// The leading characters of a random UUID that make each body its own.
const UNIQUE_SUFFIX_LENGTH = 8;
// The live joins a scenario fails before one answers, and the join attempts a retry scenario waits for.
const FAILED_LIVE_JOINS = 2;
const JOIN_ATTEMPTS_SEEN = 3;
// The room's message rows, and its banner, input and ready marker.
const ROOM = '[data-role="family-chat-room"]';
const ROW = '[data-role="family-chat-message"]';
const BANNER = '[data-role="family-chat-offline-banner"]';

interface Scenario {
  readonly gate: JoinGate;
  readonly identity: InstanceIdentities;
  readonly bodies: Map<string, string>;
}

const scenarios = new WeakMap<Page, Scenario>();

function scenarioOf(page: Page): Scenario {
  const scenario = scenarios.get(page);
  if (!scenario) {
    throw new Error("no family chat visitor has opened the room");
  }
  return scenario;
}

function bodyOf(page: Page, label: string): string {
  const body = scenarioOf(page).bodies.get(label);
  if (body === undefined) {
    throw new Error(`no message was committed as "${label}"`);
  }
  return body;
}

function rowWith(page: Page, body: string): Locator {
  return page.locator(ROW).filter({ hasText: body });
}

// The visitor opens the room, then the room is reloaded under the fault the scenario sets: the first join of the reload
// is the one the gate governs. The gate is installed after the first open, so its counts start at zero.
async function reopenUnder(
  page: Page,
  path: string,
  setUp: (gate: JoinGate) => Promise<void> | void,
): Promise<void> {
  expect(path).toBe(ROOM_ROUTE);
  const identity = await openFamilyChatRoom(page);
  const gate = await installJoinGate(page);
  await setUp(gate);
  scenarios.set(page, { bodies: new Map(), gate, identity });
  await page.reload();
}

async function commit(
  browser: Browser,
  page: Page,
  label: string,
): Promise<void> {
  const scenario = scenarioOf(page);
  const body = `Family chat ${label} ${crypto.randomUUID().slice(0, UNIQUE_SUFFIX_LENGTH)}`;
  scenario.bodies.set(label, body);
  await postAsAnotherMember(browser, scenario.identity, 1, body);
}

// --- Given ---------------------------------------------------------------------------------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message committed while the live join is pending appears once the room is ready
Given(
  "a visitor opens {string} while the live subscription is still joining",
  async ({ page }, path: string) => {
    await reopenUnder(page, path, (gate) => {
      gate.holdNextJoin();
    });
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A join that never settles leaves the room usable and joins again
Given(
  "a visitor opens {string} while the live subscription never settles",
  async ({ page }, path: string) => {
    await reopenUnder(page, path, (gate) => {
      gate.holdNextJoin();
    });
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A late join after a timeout leaves no second live subscription open
Given(
  "a visitor opens {string} while the first live join is held past its timeout",
  async ({ page }, path: string) => {
    // The subscription's reply is the part held past the timeout: the control channel joins at once.
    await reopenUnder(page, path, (gate) => {
      gate.holdNextSubscription();
    });
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A failed join is retried with growing delays until it succeeds
Given(
  "a visitor opens {string} while the first two live joins fail",
  async ({ page }, path: string) => {
    await reopenUnder(page, path, (gate) => {
      gate.failNextJoins(FAILED_LIVE_JOINS);
    });
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The offline banner clears once the room has caught up
Given(
  "a visitor opens {string} while the first live join fails",
  async ({ page }, path: string) => {
    await reopenUnder(page, path, (gate) => {
      gate.failNextJoins(1);
    });
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Reaching the newest message during the join still fills the gap
Given(
  "a visitor opens {string} with unread messages past one page while the live subscription is still joining",
  async ({ page }, path: string) => {
    expect(path).toBe(ROOM_ROUTE);
    const identity = await openFamilyChatRoom(page);
    await waitForRoomReady(page);
    await seedFamilyChatMessages(page, RESUME_MESSAGE_PAGE_SIZE + UNREAD_EXTRA);
    const [oldest] = await renderedMessageIds(page);
    expect(oldest).toBeDefined();
    await rememberReadPosition(page, oldest ?? "");
    const gate = await installJoinGate(page);
    gate.holdNextJoin();
    scenarios.set(page, { bodies: new Map(), gate, identity });
    await page.reload();
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message that arrives early is shown in its server order
Given("the catch-up after the live join is held", async ({ page }) => {
  scenarioOf(page).gate.holdCatchUps();
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A missed message is still fetched after its catch-up fails
Given("the catch-up after the live join fails", async ({ page }) => {
  scenarioOf(page).gate.failCatchUps(true);
});

// --- When ----------------------------------------------------------------------------------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Reaching the newest message during the join still fills the gap
When(
  "the visitor reaches the newest message while the live subscription is still joining",
  async ({ page }) => {
    await readDownToNewest(page);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message committed while the live join is pending appears once the room is ready
When(
  "a message is committed while the live subscription is still joining",
  async ({ browser, page }) => {
    await commit(browser, page, "joining");
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A missed message is still fetched after its catch-up fails
When(
  "a message is committed while the room is live",
  async ({ browser, page }) => {
    await commit(browser, page, "live");
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The offline banner clears once the room has caught up
When(
  "a message is committed while the live subscription is down",
  async ({ browser, page }) => {
    await commit(browser, page, "down");
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message committed while the live join is pending appears once the room is ready
When("the live subscription finishes joining", async ({ page }) => {
  await scenarioOf(page).gate.releaseHeldJoins();
  await expect(page.locator(ROOM)).toHaveAttribute(
    "data-connection-state",
    "ready",
    { timeout: 15_000 },
  );
  await expect
    .poll(() => scenarioOf(page).gate.acknowledged(), { timeout: 15_000 })
    .toBeGreaterThan(0);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A join that never settles leaves the room usable and joins again
When("the live subscription joins on a later attempt", async ({ page }) => {
  await expect
    .poll(() => scenarioOf(page).gate.acknowledged(), { timeout: 30_000 })
    .toBeGreaterThan(0);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A missed message is still fetched after its catch-up fails
When(
  "the connection is re-established and the catch-up succeeds",
  async ({ page }) => {
    const { gate } = scenarioOf(page);
    gate.failCatchUps(false);
    await gate.dropSockets();
    await waitForRoomReady(page);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message that arrives early is shown in its server order
When("the held catch-up is released", async ({ page }) => {
  await scenarioOf(page).gate.releaseCatchUps();
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A late join after a timeout leaves no second live subscription open
When("the held live join finally answers", async ({ page }) => {
  await scenarioOf(page).gate.releaseHeldSubscriptions();
});

// --- Then ----------------------------------------------------------------------------------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message committed while the live join is pending appears once the room is ready
Then("the room is not ready", async ({ page }) => {
  await expect(page.locator(ROOM)).not.toHaveAttribute(
    "data-connection-state",
    "ready",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A join that never settles leaves the room usable and joins again
Then("the room is ready", async ({ page }) => {
  await waitForRoomReady(page);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A join that never settles leaves the room usable and joins again
Then("the offline banner is shown", async ({ page }) => {
  await expect(page.locator(BANNER)).toBeVisible({ timeout: 30_000 });
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The offline banner clears once the room has caught up
Then("the offline banner is hidden", async ({ page }) => {
  await expect(page.locator(BANNER)).toBeHidden({ timeout: 30_000 });
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A join that never settles leaves the room usable and joins again
Then("the message box accepts input", async ({ page }) => {
  await expect(composerInput(page)).toBeEditable();
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message committed while the live join is pending appears once the room is ready
Then(
  "the room shows the message committed while the live subscription was joining",
  async ({ page }) => {
    await expect(rowWith(page, bodyOf(page, "joining"))).toBeVisible({
      timeout: 15_000,
    });
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A missed message is still fetched after its catch-up fails
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A live message still arrives once a failed or timed-out live join has recovered
Then(
  "the room shows the message committed while the room was live",
  async ({ page }) => {
    await expect(rowWith(page, bodyOf(page, "live"))).toBeVisible({
      timeout: 15_000,
    });
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The offline banner clears once the room has caught up
Then(
  "the room shows the message committed while the live subscription was down",
  async ({ page }) => {
    await expect(rowWith(page, bodyOf(page, "down"))).toBeVisible({
      timeout: 30_000,
    });
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message that arrives early is shown in its server order
Then(
  "the room shows the message committed while the live subscription was joining before the message committed while the room was live",
  async ({ page }) => {
    const joining = bodyOf(page, "joining");
    const live = bodyOf(page, "live");
    await expect
      .poll(
        async () => {
          const texts = await page.locator(ROW).allTextContents();
          const joinedAt = texts.findIndex((text) => text.includes(joining));
          const liveAt = texts.findIndex((text) => text.includes(live));
          return joinedAt !== -1 && liveAt > joinedAt;
        },
        { timeout: 15_000 },
      )
      .toBe(true);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A failed join is retried with growing delays until it succeeds
Then("each retry waits longer than the one before it", async ({ page }) => {
  const sent = scenarioOf(page).gate.joinSentAt();
  expect(sent.length).toBeGreaterThanOrEqual(JOIN_ATTEMPTS_SEEN);
  const [first, second, third] = sent.slice(-JOIN_ATTEMPTS_SEEN);
  const firstDelay = (second ?? 0) - (first ?? 0);
  const secondDelay = (third ?? 0) - (second ?? 0);
  expect(secondDelay).toBeGreaterThan(firstDelay);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A late join after a timeout leaves no second live subscription open
Then("the stale live subscription is cancelled", async ({ page }) => {
  await expect
    .poll(() => scenarioOf(page).gate.cancelled(), { timeout: 15_000 })
    .toBeGreaterThan(0);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A late join after a timeout leaves no second live subscription open
Then("the room has one live subscription", async ({ page }) => {
  const { gate } = scenarioOf(page);
  await expect
    .poll(() => gate.acknowledged() - gate.cancelled(), { timeout: 15_000 })
    .toBe(1);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message committed while the live join is pending appears once the room is ready
Then("the message committed during the join is shown", async ({ page }) => {
  await expect(rowWith(page, bodyOf(page, "joining"))).toBeVisible({
    timeout: 15_000,
  });
});
