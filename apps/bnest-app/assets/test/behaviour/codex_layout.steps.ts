import { forgetScenario } from "./support/scenario_memory";
import type { StepDefinition } from "./family_chat.steps";
import { registry } from "./codex_layout.part1.steps";

export function codexLayoutSteps(): readonly StepDefinition[] {
  return registry;
}

/** Forgets the layout a scenario set up; `verify.ts` calls this after every scenario. */
export function resetCodexLayout(): void {
  forgetScenario();
}

export * from "./codex_layout.part1.steps";
export * from "./codex_layout.part2.steps";
export * from "./codex_layout.part3.steps";
export * from "./codex_layout.part4.steps";
export * from "./codex_layout.part5.steps";
export * from "./codex_layout.part6.steps";
export * from "./codex_layout.part7.steps";
export * from "./codex_layout.part8.steps";
export * from "./codex_layout.part9.steps";
export * from "./codex_layout.part10.steps";
export * from "./codex_layout.part11.steps";
