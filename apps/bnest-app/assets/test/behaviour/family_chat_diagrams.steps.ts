// Step bindings for the `Diagrams in messages` rule of specs/apps/bnest/app-fe/behaviours/family_chat.feature
// (ADR 004, Decision 3).
//
// The room is the one `family_chat.steps.ts` opens (`support/browser_room.ts`). The page loads a stand-in for the
// diagram engine with the engine's contract (`support/fake_diagram_engine.ts`), so the shipped renderer runs its own
// queue, cache, figure and placement code. Mermaid's real layout, the 320 px fit, the injection canary and the
// request recorder are proved in Chromium (`bnest-app-fe-e2e`).
//
// A message's body is the Markdown the feature's docstring holds, as the member typed it. Each body that a server
// reply needs has a recorded production rendering in `support/family_chat_rendered_bodies.json`.

import * as familyChatDiagramsSupportModule from "./family_chat_diagrams_support";
import * as familyChatDiagrams1StepsModule from "./family_chat_diagrams_1.steps";
import * as familyChatDiagrams2StepsModule from "./family_chat_diagrams_2.steps";
export { familyChatDiagramSteps } from "./family_chat_diagrams_support";

export const loadedModules = [
  familyChatDiagramsSupportModule,
  familyChatDiagrams1StepsModule,
  familyChatDiagrams2StepsModule,
];
