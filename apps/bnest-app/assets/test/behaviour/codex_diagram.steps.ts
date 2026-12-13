import * as codexDiagramSupportModule from "./codex_diagram_support";
import * as codexDiagramSupport2Module from "./codex_diagram_support_2";
import * as codexDiagramSupport3Module from "./codex_diagram_support_3";
import * as codexDiagramSupport4Module from "./codex_diagram_support_4";
export { resetCodexDiagram } from "./codex_diagram_support";
export { codexDiagramSteps } from "./codex_diagram_support_4";

export const loadedModules = [
  codexDiagramSupportModule,
  codexDiagramSupport2Module,
  codexDiagramSupport3Module,
  codexDiagramSupport4Module,
];
