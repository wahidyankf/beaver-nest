// Step bindings for the `@fe-vitest-unit` scenarios of
// specs/apps/bnest/app-fe/behaviours/family_chat.feature -- every rule
// except the reply ones, which `family_chat_reply.steps.ts` binds.
//
// Every scenario runs the production room the way a browser does
// (`support/browser_room.ts`): the shipped template, a fresh copy of
// `js/family_chat.js` per page load, and the member's own input. A When acts
// the way a member or the network does -- typing, pressing a key, clicking,
// the connection going away -- and a Then reads what the room rendered or
// what reached the server, never a flag the room keeps about itself.

import * as familyChatStepsBaseModule from "./family_chat_steps_base.steps";
import * as familyChatSendModule from "./family_chat_send.steps";
import * as familyChatQueueModule from "./family_chat_queue.steps";
import * as familyChatQueueControlsModule from "./family_chat_queue_controls.steps";
import * as familyChatSocketModule from "./family_chat_socket.steps";
import * as familyChatOfflineModule from "./family_chat_offline.steps";
import * as familyChatUnreadModule from "./family_chat_unread.steps";
import * as familyChatFocusModule from "./family_chat_focus.steps";
import * as familyChatScrollModule from "./family_chat_scroll.steps";
import * as familyChatRoomModule from "./family_chat_room.steps";
export type { StepContext } from "./family_chat_steps_base.steps";
export type { StepHandler } from "./family_chat_steps_base.steps";
export type { StepDefinition } from "./family_chat_steps_base.steps";
export { familyChatSteps } from "./family_chat_steps_base.steps";

export const loadedModules = [
  familyChatStepsBaseModule,
  familyChatSendModule,
  familyChatQueueModule,
  familyChatQueueControlsModule,
  familyChatSocketModule,
  familyChatOfflineModule,
  familyChatUnreadModule,
  familyChatFocusModule,
  familyChatScrollModule,
  familyChatRoomModule,
];
