// Step bindings for the Family Chat rules of specs/apps/bnest/app-fe/behaviours/family_chat.feature (tag `@fe-vitest-unit`)
// that cover the phone layout budget, the composer hint, and the single light appearance (ADR 005, owner request of
// 2026-11-13). Each Then reads the declared values of the shipped stylesheet for the scenario's viewport and pointer;
// the rendered boxes are measured in Chromium by `bnest-app-fe-e2e`, which owns the same step texts.

import * as familyChatPhoneSupportModule from "./family_chat_phone_support";
import * as familyChatPhone1StepsModule from "./family_chat_phone_1.steps";
export { familyChatPhoneSteps } from "./family_chat_phone_support";
export { resetFamilyChatPhone } from "./family_chat_phone_support";

export const loadedModules = [
  familyChatPhoneSupportModule,
  familyChatPhone1StepsModule,
];
