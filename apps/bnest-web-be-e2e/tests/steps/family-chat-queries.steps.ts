// `family_chat_graphql.feature`'s room, pagination and safe-error scenarios,
// posted at the exact origin by the member the Background logged in (or, for
// the visitor, by a page holding no identity at all).
//
// The scenario's test instance holds its own room, seeded by the release
// migration, so each Then reads the room as the server reports it now -- a
// second query, never a count kept here.
//
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: A member queries the authorized room list
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: A member queries Ruang Keluarga by its slug
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: The latest page is returned without a cursor
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: A beforeId page returns older history
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: An afterId page returns catch-up history
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: A message page request with invalid arguments is rejected
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: A page asks for each message's body HTML once
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: A page that asks for each message's body HTML under ten aliases is refused
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: An unauthenticated visitor is denied family chat data
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: A missing room is reported safely without enumerating hidden rooms

import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import {
  requireResponse,
  resetFamilyChatScenario,
  scenario,
} from "../support/family-chat-state";
import {
  dataField,
  pageNodes,
  postGraphQl,
  queryFamilyChatMessages,
  sendFamilyChatMessage,
} from "../support/graphql";
import type { FamilyChatPageVariables } from "../support/graphql";
import {
  arrayAt,
  isArray,
  isRecord,
  stringAt,
} from "../../../../libs/ts-test-support/src/e2e/json-object.mts";

// The history Given commits five messages; the cursor steps use the middle three (the second to the fourth).
const HISTORY_MESSAGES = 5;
const MIDDLE_END = 4;
// The most messages one page holds.
const PAGE_LIMIT = 50;
// The aliases the over-budget bodyHtml query asks under.
const BODY_HTML_ALIASES = 10;

const { Before, Given, Then, When } = createBdd();

Before(() => {
  resetFamilyChatScenario();
});

// A node of the page the scenario's last query answered. Only the body HTML query selects `bodyHtml`.
interface QueriedNode {
  readonly id: string;
  readonly bodyHtml: unknown;
}

interface QueriedPage {
  readonly nodes: readonly QueriedNode[];
  readonly hasOlder: unknown;
  readonly hasNewer: unknown;
}

// A room's name and slug. Any other room shape fails.
function nameAndSlug(room: unknown): [unknown, unknown] {
  if (!isRecord(room)) {
    throw new TypeError(
      `a family chat room is not an object: ${JSON.stringify(room)}`,
    );
  }
  return [room["name"], room["slug"]];
}

const ROOM_FIELDS = "id slug name roomKind memberPostingEnabled";

async function queryPage(
  page: Page,
  variables: FamilyChatPageVariables,
): Promise<void> {
  scenario.response = await queryFamilyChatMessages(
    page,
    page.context().request,
    variables,
  );
}

// One page of 50 messages asking for each message's body HTML `count` times: the
// second alias onward is what the server's complexity budget refuses.
async function queryBodyHtmlPage(page: Page, count: number): Promise<void> {
  const bodyHtml =
    count === 1
      ? "bodyHtml"
      : Array.from(
          { length: count },
          (_, index) => `html${index + 1}: bodyHtml`,
        ).join(" ");
  scenario.response = await postGraphQl(
    page,
    page.context().request,
    `query($roomSlug: String!) {
      familyChatMessages(roomSlug: $roomSlug, limit: 50) {
        nodes { id ${bodyHtml} }
        hasOlder
        hasNewer
      }
    }`,
    { roomSlug: "ruang-keluarga" },
  );
}

// The page the scenario's last query answered, or a failure naming the errors it answered instead: a Then that
// silently read an empty page would pass for the wrong reason.
function responsePage(): QueriedPage {
  const response = requireResponse();
  const page = dataField(response, "familyChatMessages");
  if (response.errors !== undefined || !isRecord(page)) {
    throw new Error(`no message page: ${JSON.stringify(response.errors)}`);
  }
  return {
    hasNewer: page["hasNewer"],
    hasOlder: page["hasOlder"],
    nodes: arrayAt(page, "nodes", "the family chat message page").map(
      (node) => {
        if (!isRecord(node)) {
          throw new TypeError(
            `a family chat message page node is not an object: ${JSON.stringify(node)}`,
          );
        }
        return {
          bodyHtml: node["bodyHtml"],
          id: stringAt(node, "id", "a family chat message node"),
        };
      },
    ),
  };
}

function ascendingIds(): number[] {
  const ids = responsePage().nodes.map((node) => Number(node.id));
  expect(ids, "page IDs ascend").toEqual(ids.toSorted((a, b) => a - b));
  return ids;
}

function knownIds(): string[] {
  expect(scenario.historyIds, "the history Given committed five").toHaveLength(
    HISTORY_MESSAGES,
  );
  return scenario.historyIds.slice(1, MIDDLE_END);
}

When("the user queries the family chat room list", async ({ page }) => {
  scenario.response = await postGraphQl(
    page,
    page.context().request,
    `query { familyChatRooms { ${ROOM_FIELDS} } }`,
  );
});

Then(
  "the response lists exactly the active {string} room",
  ({ page: _page }, name: string) => {
    const response = requireResponse();
    expect(response.errors, JSON.stringify(response.errors)).toBeUndefined();
    const rooms = dataField(response, "familyChatRooms") ?? [];
    if (!isArray(rooms)) {
      throw new TypeError(
        `familyChatRooms is not a list: ${JSON.stringify(rooms)}`,
      );
    }
    expect(rooms.map((room) => nameAndSlug(room))).toEqual([
      [name, "ruang-keluarga"],
    ]);
  },
);

When(
  "the user queries the family chat room {string}",
  async ({ page }, slug: string) => {
    scenario.response = await postGraphQl(
      page,
      page.context().request,
      `query($slug: String!) { familyChatRoom(slug: $slug) { ${ROOM_FIELDS} } }`,
      { slug },
    );
  },
);

Then(
  "the response returns the {string} room",
  ({ page: _page }, name: string) => {
    const response = requireResponse();
    expect(response.errors, JSON.stringify(response.errors)).toBeUndefined();
    const room = dataField(response, "familyChatRoom");
    expect(isRecord(room) ? room["name"] : undefined).toBe(name);
    expect(isRecord(room) ? room["slug"] : undefined).toBe("ruang-keluarga");
  },
);

// Safe: the code, no data for any operation, and no detail beside the code.
Then(
  "the response is a safe {string} error",
  ({ page: _page }, code: string) => {
    const response = requireResponse();
    expect(response.errors?.map((error) => error.extensions?.["code"])).toEqual(
      [code],
    );
    expect(Object.keys(response.errors?.[0]?.extensions ?? {})).toEqual([
      "code",
    ]);
    for (const value of Object.values(
      isRecord(response.data) ? response.data : {},
    )) {
      expect(value).toBeNull();
    }
  },
);

// One after another, so the history's order is the order of its IDs.
async function commitHistory(
  page: Page,
  tag: string,
  index: number,
): Promise<void> {
  if (index > HISTORY_MESSAGES) {
    return;
  }
  const sent = await sendFamilyChatMessage(
    page,
    page.context().request,
    `history ${index} ${tag}`,
    randomUUID(),
  );
  expect(sent.errors, JSON.stringify(sent.errors)).toBeUndefined();
  scenario.historyIds.push(sent.data?.sendFamilyChatMessage?.id ?? "");
  await commitHistory(page, tag, index + 1);
}

Given(
  "the family chat room holds a known ordered history of messages",
  async ({ page }) => commitHistory(page, randomUUID(), 1),
);

When("the user queries family chat messages with no cursor", async ({ page }) =>
  queryPage(page, {}),
);

// The latest page: ascending, at most 50, ending at the newest message, which
// is the last one the history Given committed, and holding that whole history.
Then("the response returns at most 50 messages ascending by server ID", () => {
  const ids = ascendingIds();
  expect(ids.length).toBeLessThanOrEqual(PAGE_LIMIT);
  expect(ids.slice(-HISTORY_MESSAGES)).toEqual(scenario.historyIds.map(Number));
});

Then(
  "every message in the response has body HTML containing {string}",
  ({ request: _request }, fragment: string) => {
    const { nodes } = responsePage();
    expect(nodes.length, "the page holds messages").toBeGreaterThan(0);
    for (const node of nodes) {
      expect(node.bodyHtml ?? "", `message ${node.id}`).toContain(fragment);
    }
  },
);

Then(
  '"hasOlder" reflects whether an older message exists',
  async ({ page }) => {
    const oldest = responsePage().nodes[0]?.id;
    expect(oldest, "the page holds a message").toBeDefined();
    const older = pageNodes(
      await queryFamilyChatMessages(page, page.context().request, {
        beforeId: oldest ?? "",
        limit: 1,
      }),
    );
    expect(responsePage().hasOlder).toBe(older.length > 0);
  },
);

When(
  "the user queries family chat messages before a known message ID",
  async ({ page }) => queryPage(page, { beforeId: knownIds()[0] ?? "" }),
);

Then("the response returns older messages ascending by server ID", () => {
  const ids = ascendingIds();
  const first = Number(knownIds()[0]);
  expect(ids.every((id) => id < first)).toBe(true);
  expect(ids.at(-1)).toBe(Number(scenario.historyIds[0]));
});

When(
  "the user queries family chat messages after a known committed message ID",
  async ({ page }) => queryPage(page, { afterId: knownIds()[2] ?? "" }),
);

Then("the response returns newer messages ascending by server ID", () => {
  const ids = ascendingIds();
  const last = Number(knownIds()[2]);
  expect(ids.every((id) => id > last)).toBe(true);
  expect(ids[0]).toBe(Number(scenario.historyIds[4]));
});

Then('"hasNewer" reflects whether another page remains', async ({ page }) => {
  const newest = responsePage().nodes.at(-1)?.id;
  expect(newest, "the page holds a message").toBeDefined();
  const newer = pageNodes(
    await queryFamilyChatMessages(page, page.context().request, {
      afterId: newest ?? "",
      limit: 1,
    }),
  );
  expect(responsePage().hasNewer).toBe(newer.length > 0);
});

When(
  "the user queries family chat messages with both a beforeId and an afterId",
  async ({ page }) =>
    queryPage(page, {
      afterId: knownIds()[0] ?? "",
      beforeId: knownIds()[2] ?? "",
    }),
);

When(
  "the user queries family chat messages with limit {int}",
  async ({ page }, limit: number) => queryPage(page, { limit }),
);

When(
  "the user queries one page of family chat messages asking for bodyHtml once",
  async ({ page }) => queryBodyHtmlPage(page, 1),
);

When(
  "the user queries one page of family chat messages asking for bodyHtml under ten aliases",
  async ({ page }) => queryBodyHtmlPage(page, BODY_HTML_ALIASES),
);

// The Background logged a member in; the visitor is a browser with no
// identity cookie, which the server sends back to the login page.
Given("a visitor has no authenticated Bnest session", async ({ page }) => {
  await page.context().clearCookies();
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/u);
});

When("the visitor queries the family chat room list", async ({ page }) => {
  scenario.response = await postGraphQl(
    page,
    page.context().request,
    `query { familyChatRooms { ${ROOM_FIELDS} } }`,
  );
});
