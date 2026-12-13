import type { StepDefinition } from "./family_chat.steps";
import { closeWorld } from "./support/browser_room";
import { forgetScenario } from "./support/scenario_memory";
import { registry } from "./family_chat_reply.part1.steps";

export function familyChatReplySteps(): readonly StepDefinition[] {
  return registry;
}

/** Tears the scenario's pages and memory down, whether it passed or not. */
export async function resetScenario(): Promise<void> {
  forgetScenario();
  await closeWorld();
}

export * from "./family_chat_reply.part1.steps";
export * from "./family_chat_reply.part2.steps";
export * from "./family_chat_reply.part3.steps";
export * from "./family_chat_reply.part4.steps";
export * from "./family_chat_reply.part5.steps";
export * from "./family_chat_reply.part6.steps";
export * from "./family_chat_reply.part7.steps";
export * from "./family_chat_reply.part8.steps";
export * from "./family_chat_reply.part9.steps";
export * from "./family_chat_reply.part10.steps";

export {
  openMenuOn,
  chooseMenuItem,
  replyThroughMenu,
} from "./family_chat_reply.part1.steps";
