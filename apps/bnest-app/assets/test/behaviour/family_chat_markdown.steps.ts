// Step bindings for the `Formatted messages` rule of
// specs/apps/bnest/app-fe/behaviours/family_chat.feature.
//
// The room is the one `family_chat.steps.ts` opens (`support/browser_room.ts`). A message another member sends
// reaches it as the server committed it, carrying the `bodyHtml` the production renderer produced for its body
// (`support/family_chat_rendered_bodies.json`). "The message" a Then reads is the one the scenario's last Given,
// When, or send named; a Then reads only what the room rendered (the body element, its computed style, the roving
// stop), never a value a binding stored.
//
// Two layers stay with the Playwright adapter: an image's load (`naturalWidth`) and a table's real fit in a phone
// width. Here the image element and its address are read, and the shipped stylesheet's declared width rules are
// read through the page's computed style.

import * as familyChatMarkdownSupportModule from "./family_chat_markdown_support";
import * as familyChatMarkdown1StepsModule from "./family_chat_markdown_1.steps";
import * as familyChatMarkdown2StepsModule from "./family_chat_markdown_2.steps";
export { familyChatMarkdownSteps } from "./family_chat_markdown_support";

export const loadedModules = [
  familyChatMarkdownSupportModule,
  familyChatMarkdown1StepsModule,
  familyChatMarkdown2StepsModule,
];
