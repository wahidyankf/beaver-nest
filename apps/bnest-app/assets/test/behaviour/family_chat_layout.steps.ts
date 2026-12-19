// Step bindings for the layout scenarios of specs/apps/bnest/app-fe/behaviours/family_chat.feature that are tagged
// `@fe-vitest-unit`: a short screen, a narrow phone's message width, the composer's growth, and the Send button's
// contrast.
//
// happy-dom has no layout engine. Each Then here checks what the shipped stylesheet declares for the scenario's
// viewport (`support/shipped_css.ts`), and the composer's height is the value the real wiring writes. The rendered
// boxes are measured in Chromium by `bnest-app-fe-e2e`, which owns the same step texts.

import "./family_chat_layout_1.steps";
import "./family_chat_layout_2.steps";

export { familyChatLayoutSteps } from "./family_chat_layout_support";
