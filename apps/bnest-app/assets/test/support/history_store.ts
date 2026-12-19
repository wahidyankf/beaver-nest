// A store double for `history.js`'s plain unit tests: it implements the
// `HistoryStore` contract `history.js` calls (the browser implements it in
// `real_store.js`) and records what it was asked to render, so a test can
// read back which page the room landed on without a DOM.

import type { RenderableMessage } from "../../js/family_chat/real_store.js";

/** The fields of a message the double reads: it records ids only. */
type MessageIds = Readonly<Pick<RenderableMessage, "id" | "clientMessageId">>;

/** The parts of a resumed page (`history.js`'s `ResumedPage`) the double reads. */
interface ResumedIds {
  readonly contextNodes: readonly MessageIds[];
  readonly unreadNodes: readonly MessageIds[];
  readonly hasOlder: boolean;
  readonly hasNewer: boolean;
}

function idOf(message: MessageIds): string {
  return message.id ?? message.clientMessageId ?? "";
}

export interface HistoryStore {
  renderInitial: (messages: readonly MessageIds[], older?: boolean) => void;
  renderResumed: (page: ResumedIds) => void;
  prependOlder: (messages: readonly MessageIds[], older?: boolean) => void;
  appendNewer: (messages: readonly MessageIds[], newer?: boolean) => void;
  scrolledToBottom: () => void;
  newestId: () => string | null;
  oldestId: () => string | null;
  hasNewer: () => boolean;
  hasOlder: () => boolean;
  isAtBottom: () => boolean;
  hasRendered: (id: string) => boolean;
  firstMessageInViewId: () => string | null;
  unreadDividerBeforeId: () => string | null;
  contextCount: () => number;
}

interface HistoryState {
  ids: string[];
  contextCount: number;
  dividerBeforeId: string | null;
  positionedOnId: string | null;
  hasOlder: boolean;
  hasNewer: boolean;
  atBottom: boolean;
}

function historyWriters(
  state: HistoryState,
): Pick<HistoryStore, "renderInitial" | "renderResumed"> {
  return {
    renderInitial(messages: readonly MessageIds[], older?: boolean): void {
      state.ids = messages.map((item) => idOf(item));
      state.contextCount = 0;
      state.dividerBeforeId = null;
      state.hasOlder = messages.length === 0 ? false : (older ?? true);
      state.hasNewer = false;
      state.positionedOnId = state.ids.at(-1) ?? null;
      state.atBottom = true;
    },

    renderResumed({
      contextNodes,
      unreadNodes,
      hasOlder: older,
      hasNewer: newer,
    }: ResumedIds): void {
      state.ids = [...contextNodes, ...unreadNodes].map((item) => idOf(item));
      state.contextCount = contextNodes.length;
      state.dividerBeforeId = unreadNodes[0] ? idOf(unreadNodes[0]) : null;
      state.hasOlder = older;
      state.hasNewer = newer;
      state.positionedOnId = state.dividerBeforeId;
      state.atBottom = false;
    },
  };
}

function historyAppenders(
  state: HistoryState,
): Pick<HistoryStore, "prependOlder" | "appendNewer" | "scrolledToBottom"> {
  return {
    appendNewer(messages: readonly MessageIds[], newer?: boolean): void {
      state.ids = [...state.ids, ...messages.map((item) => idOf(item))];
      state.hasNewer = Boolean(newer);
      state.atBottom = false;
    },

    prependOlder(messages: readonly MessageIds[], older?: boolean): void {
      state.ids = [...messages.map((item) => idOf(item)), ...state.ids];
      state.contextCount += messages.length;
      state.hasOlder = Boolean(older);
    },

    scrolledToBottom(): void {
      state.atBottom = true;
      if (!state.hasNewer) {
        state.positionedOnId = state.ids.at(-1) ?? null;
      }
    },
  };
}

function historyReaders(
  state: HistoryState,
): Omit<
  HistoryStore,
  | keyof ReturnType<typeof historyWriters>
  | keyof ReturnType<typeof historyAppenders>
> {
  return {
    /**
     * How many already-read messages were loaded above the unread marker.
     * @returns {number} The count.
     */
    contextCount: (): number => state.contextCount,
    /**
     * The message the room placed the visitor on.
     * @returns {string | null} The message id, or null.
     */
    firstMessageInViewId: (): string | null => state.positionedOnId,
    hasNewer: (): boolean => state.hasNewer,
    hasOlder: (): boolean => state.hasOlder,
    hasRendered: (id: string): boolean => state.ids.includes(id),
    isAtBottom: (): boolean => state.atBottom,
    newestId: (): string | null => state.ids.at(-1) ?? null,
    oldestId: (): string | null => state.ids[0] ?? null,
    /**
     * The id the unread marker sits immediately above, if it is shown.
     * @returns {string | null} The message id, or null.
     */
    unreadDividerBeforeId: (): string | null => state.dividerBeforeId,
  };
}

export function createHistoryStore(): HistoryStore {
  const state: HistoryState = {
    atBottom: true,
    contextCount: 0,
    dividerBeforeId: null,
    hasNewer: false,
    hasOlder: false,
    ids: [],
    positionedOnId: null,
  };

  return {
    ...historyWriters(state),
    ...historyAppenders(state),
    ...historyReaders(state),
  };
}
