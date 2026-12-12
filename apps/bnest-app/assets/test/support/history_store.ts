// A store double for `history.js`'s plain unit tests: it implements the
// `HistoryStore` contract `history.js` calls (the browser implements it in
// `real_store.js`) and records what it was asked to render, so a test can
// read back which page the room landed on without a DOM.

type RenderableMessage =
  import("../../js/family_chat/real_store.js").RenderableMessage;
type ResumedPage = import("../../js/family_chat/history.js").ResumedPage;

function idOf(message: RenderableMessage): string {
  return message.id ?? message.clientMessageId ?? "";
}

export interface HistoryStore {
  renderInitial(messages: RenderableMessage[], older?: boolean): void;
  renderResumed(page: ResumedPage): void;
  prependOlder(messages: RenderableMessage[], older?: boolean): void;
  appendNewer(messages: RenderableMessage[], newer?: boolean): void;
  scrolledToBottom(): void;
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
    renderInitial(messages: RenderableMessage[], older?: boolean): void {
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
    }: ResumedPage): void {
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
    prependOlder(messages: RenderableMessage[], older?: boolean): void {
      state.ids = [...messages.map((item) => idOf(item)), ...state.ids];
      state.contextCount += messages.length;
      state.hasOlder = Boolean(older);
    },

    appendNewer(messages: RenderableMessage[], newer?: boolean): void {
      state.ids = [...state.ids, ...messages.map((item) => idOf(item))];
      state.hasNewer = Boolean(newer);
      state.atBottom = false;
    },

    scrolledToBottom(): void {
      state.atBottom = true;
      if (!state.hasNewer) state.positionedOnId = state.ids.at(-1) ?? null;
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
    newestId: (): string | null => state.ids.at(-1) ?? null,
    oldestId: (): string | null => state.ids[0] ?? null,
    hasNewer: (): boolean => state.hasNewer,
    hasOlder: (): boolean => state.hasOlder,
    isAtBottom: (): boolean => state.atBottom,
    hasRendered: (id: string): boolean => state.ids.includes(id),

    /** The message the room placed the visitor on. */
    firstMessageInViewId: (): string | null => state.positionedOnId,
    /** The id the unread marker sits immediately above, if it is shown. */
    unreadDividerBeforeId: (): string | null => state.dividerBeforeId,
    /** How many already-read messages were loaded above the unread marker. */
    contextCount: (): number => state.contextCount,
  };
}

export function createHistoryStore(): HistoryStore {
  const state: HistoryState = {
    ids: [],
    contextCount: 0,
    dividerBeforeId: null,
    positionedOnId: null,
    hasOlder: false,
    hasNewer: false,
    atBottom: true,
  };

  return {
    ...historyWriters(state),
    ...historyAppenders(state),
    ...historyReaders(state),
  };
}
