import type {
  StepDefinition,
  StepHandler,
} from "./family_chat_steps_base.steps";
import { assertThat } from "./family_chat_steps_base.steps";
import { activePage, device } from "./support/browser_room";
import { asDom, asDouble } from "../support/boundary";
import { declarationsFor } from "../support/shipped_css";
import { familyLaidOutEnv } from "./family_chat_phone_support";

/*
 * Step bindings for family_chat.feature's "Compact single-row Family Chat
 * header" rule: the header keeps the back link, the room title and the
 * notifications control on one row at every width, sizes to its content,
 * and names its push controls fully while showing compact labels. Split
 * from `family_chat_room.steps.ts` to stay under the max-lines lint budget.
 * The rendered boxes are measured in Chromium by `bnest-app-fe-e2e`, which
 * owns the same step texts; the Thens here prove what the declared
 * stylesheet and the room template give the layout.
 */

const registry: StepDefinition[] = [];

export function step(
  expression: string,
  handler: (...args: readonly string[]) => void | Promise<void>,
): void {
  const wrapped: StepHandler = async (context, ...args) => {
    await handler(...args);
    return context;
  };
  registry.push({ expression, handler: wrapped });
}

export function familyChatRoomHeaderSteps(): readonly StepDefinition[] {
  return registry;
}

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Family Chat header keeps the brand, the title and the notifications control on one row
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Family Chat header keeps one row with notifications on
step("the visitor allows notifications", () => {
  device().push = asDouble<ReturnType<typeof device>["push"]>(
    "available, not yet decided",
  );
});

function headerElement(): HTMLElement {
  const header = activePage().document.querySelector<HTMLElement>(
    ".family-chat-header",
  );
  if (!header) {
    throw new Error("the room shows no header");
  }
  return header;
}

function titleElement(): HTMLElement {
  const title = activePage().document.querySelector<HTMLElement>(
    "#family-chat-room-title",
  );
  if (!title) {
    throw new Error("the room shows no title");
  }
  return title;
}

function pushControl(): HTMLButtonElement {
  const control = asDom<HTMLButtonElement | null>(
    activePage().elements.pushControl,
  );
  if (!control) {
    throw new Error("the room shows no push control");
  }
  return control;
}

function pushDisable(): HTMLButtonElement {
  const disable = asDom<HTMLButtonElement | null>(
    activePage().elements.pushDisable,
  );
  if (!disable) {
    throw new Error("the room shows no push disable control");
  }
  return disable;
}

step(
  "the header keeps the brand, the title and the notifications control on one row",
  () => {
    const env = familyLaidOutEnv();
    const header = declarationsFor(".family-chat-header", env);
    assertThat(
      header["flex-wrap"] === "nowrap",
      `the header wraps (flex-wrap is ${JSON.stringify(header["flex-wrap"])})`,
    );
    const title = declarationsFor("#family-chat-room-title", env);
    assertThat(
      title["flex-basis"] !== "100%",
      `the title takes its own row (flex-basis is ${JSON.stringify(title["flex-basis"])})`,
    );
  },
);

step("the header fits its own content", () => {
  const env = familyLaidOutEnv();
  const header = declarationsFor(".family-chat-header", env);
  assertThat(
    header["height"] === undefined || header["height"] === "auto",
    `the header is clamped to ${JSON.stringify(header["height"])} instead of sizing to its content`,
  );
});

step("the room title shows {string} without truncation", (name) => {
  const title = titleElement();
  assertThat(
    title.textContent.trim() === name,
    `the room title reads ${JSON.stringify(title.textContent.trim())}`,
  );
  // The fallback when the title truly runs out of room: one line, cut with
  // an ellipsis, never wrapped onto a second row or clipped by the header.
  const env = familyLaidOutEnv();
  const declared = declarationsFor("#family-chat-room-title", env);
  assertThat(
    declared["white-space"] === "nowrap",
    `the title wraps (white-space is ${JSON.stringify(declared["white-space"])})`,
  );
  assertThat(
    declared["overflow"] === "hidden",
    `the title does not clip (overflow is ${JSON.stringify(declared["overflow"])})`,
  );
  assertThat(
    declared["text-overflow"] === "ellipsis",
    `the title has no ellipsis fallback (text-overflow is ${JSON.stringify(declared["text-overflow"])})`,
  );
  assertThat(
    declared["min-width"] === "0",
    `the title cannot shrink into its row (min-width is ${JSON.stringify(declared["min-width"])})`,
  );
});

step("the notifications control visibly reads {string}", (text) => {
  const control = pushControl();
  assertThat(
    control.textContent.trim() === text,
    `the push control visibly reads ${JSON.stringify(control.textContent.trim())}`,
  );
});

step("the notifications control is named {string}", (name) => {
  const control = pushControl();
  assertThat(
    control.getAttribute("aria-label") === name,
    `the push control is named ${JSON.stringify(control.getAttribute("aria-label"))}`,
  );
});

step("the turn-off control visibly reads {string}", (text) => {
  const disable = pushDisable();
  assertThat(
    disable.textContent.trim() === text,
    `the turn-off control visibly reads ${JSON.stringify(disable.textContent.trim())}`,
  );
});

step("the turn-off control is named {string}", (name) => {
  const disable = pushDisable();
  assertThat(
    disable.getAttribute("aria-label") === name,
    `the turn-off control is named ${JSON.stringify(disable.getAttribute("aria-label"))}`,
  );
});

step("the first message starts below the header", () => {
  // Happy-dom lays nothing out, so the unit layer proves the structural
  // cause instead of the boxes: the header stays in the normal flow (never
  // fixed or absolute, so it cannot paint over the history) and sizes to
  // its own content (no fixed clamp the content can overflow). Chromium
  // measures the actual boxes.
  const env = familyLaidOutEnv();
  const header = declarationsFor(".family-chat-header", env);
  assertThat(
    !["fixed", "absolute"].includes(header["position"] ?? ""),
    `the header is taken out of the flow (position is ${JSON.stringify(header["position"])})`,
  );
  assertThat(
    header["height"] === undefined || header["height"] === "auto",
    `the header is clamped to ${JSON.stringify(header["height"])} and can paint over the history`,
  );
  assertThat(
    headerElement().querySelector("#family-chat-room-title") !== null,
    "the title is not inside the header",
  );
});
