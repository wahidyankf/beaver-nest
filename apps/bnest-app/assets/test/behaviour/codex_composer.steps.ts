import * as codexComposerSupportModule from "./codex_composer_support";
import * as codexComposerSupport2Module from "./codex_composer_support_2";
import * as codexComposer1StepsModule from "./codex_composer_1.steps";
import * as codexComposer2StepsModule from "./codex_composer_2.steps";
import * as codexComposer3StepsModule from "./codex_composer_3.steps";
import * as codexComposer4StepsModule from "./codex_composer_4.steps";
import * as codexComposer5StepsModule from "./codex_composer_5.steps";
export { codexComposerSteps } from "./codex_composer_support";
export { resetCodexComposer } from "./codex_composer_support";

export const loadedModules = [
  codexComposerSupportModule,
  codexComposerSupport2Module,
  codexComposer1StepsModule,
  codexComposer2StepsModule,
  codexComposer3StepsModule,
  codexComposer4StepsModule,
  codexComposer5StepsModule,
];
