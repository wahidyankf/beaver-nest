import { fileURLToPath } from "node:url";
import path from "node:path";
import { verifyCorpus } from "./corpus_runner";
import {
  familyChatSteps,
  familyChatAttachmentSteps,
  familyChatAttachmentHeldSteps,
  familyChatReplySteps,
  resetScenario,
  familyChatMarkdownSteps,
  familyChatDiagramSteps,
  familyChatKeyboardSteps,
  familyChatLayoutSteps,
  familyChatPhoneSteps,
  resetFamilyChatPhone,
  familyChatFollowSteps,
  resetFamilyChatFollow,
  familyChatRoomHeaderSteps,
  familyStickySteps,
} from "./family_chat_bindings";
import {
  codexDiagramSteps,
  resetCodexDiagram,
  codexLayoutSteps,
  resetCodexLayout,
  codexStickySteps,
  codexComposerSteps,
  resetCodexComposer,
  codexFollowSteps,
  resetCodexFollow,
  codexAttachmentSteps,
  resetCodexAttachments,
} from "./codex_bindings";

// oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
const here = path.dirname(fileURLToPath(import.meta.url));
const behaviours = path.resolve(here, "../../../../../specs/apps/bnest");

verifyCorpus({
  feature: "family_chat.feature",
  featurePath: path.join(behaviours, "app-fe/behaviours/family_chat.feature"),
  tag: "fe-vitest-unit",
  owner: "frontend-owned",
  // Two binding files, one corpus, one room (`support/browser_room.ts`):
  // `family_chat.steps.ts` binds the delivery, reading, and device rules,
  // `family_chat_reply.steps.ts` the reply ones, and `family_chat_markdown.steps.ts`
  // the formatted-message rule. They are merged here rather than cross-imported
  // so the "binds exactly once" and "no unused bindings" checks still see the
  // whole set.
  steps: [
    ...familyChatSteps(),
    ...familyChatAttachmentSteps(),
    ...familyChatAttachmentHeldSteps(),
    ...familyChatReplySteps(),
    ...familyChatMarkdownSteps(),
    ...familyChatDiagramSteps(),
    ...familyChatKeyboardSteps(),
    ...familyChatLayoutSteps(),
    ...familyStickySteps(),
    ...familyChatFollowSteps(),
    ...familyChatPhoneSteps(),
    ...familyChatRoomHeaderSteps(),
  ],
  // Every page a scenario opened installed its `window` and `document` on
  // `globalThis` and left timers on its clock; they come down whether the
  // scenario passed or not, so nothing reaches the next scenario.
  afterScenario: async () => {
    await resetScenario();
    resetFamilyChatFollow();
    resetFamilyChatPhone();
  },
});

verifyCorpus({
  feature: "chat.feature",
  featurePath: path.join(behaviours, "app-fe/behaviours/chat.feature"),
  tag: "fe-vitest-unit",
  owner: "frontend-owned",
  // Only the Codex reply diagram and touch or short-screen layout scenarios carry this tag in chat.feature. The
  // diagram ones are bound in `codex_diagram.steps.ts` and drive the shared diagram module with a fake engine; the
  // layout ones are bound in `codex_layout.steps.ts` and check the shipped stylesheet's declared values.
  steps: [
    ...codexDiagramSteps(),
    ...codexLayoutSteps(),
    ...codexStickySteps(),
    ...codexFollowSteps(),
    ...codexComposerSteps(),
    ...codexAttachmentSteps(),
  ],
  afterScenario: async () => {
    resetCodexDiagram();
    resetCodexLayout();
    resetCodexFollow();
    resetCodexComposer();
    await resetCodexAttachments();
  },
});
