import { rovingInvariantHolds } from "../../js/family_chat/roving_focus.js";
import {
  activePage,
  computedStyleOf,
  device,
  messageRows,
  waitFor,
} from "./support/browser_room";
import {
  CANVAS_SELECTOR,
  declaredDiagramBlock,
  PICTURE_SELECTOR,
  PICTURE_WIDTH_RULE,
} from "../support/diagram_css";
import {
  SETTLE_ATTEMPTS,
  diagramRow,
  drawnFiguresIn,
  assertThat,
  labelledFigureIn,
  settledBody,
  step,
  targetRow,
  typedBody,
} from "./family_chat_diagrams_support";

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A diagram in another message adds no tab stop to the history
step("the diagram message shows a diagram labelled {string}", async (label) => {
  await waitFor(
    () => {
      const row = messageRows().find(
        (candidate) => labelledFigureIn(candidate, label) !== undefined,
      );
      return row !== undefined;
    },
    `a drawn diagram labelled ${label} in a message`,
    SETTLE_ATTEMPTS,
  );
});

step("the diagram message adds no tab stop", () => {
  const row = diagramRow();
  const [figure] = drawnFiguresIn(row);
  if (!figure) {
    throw new Error("no diagram is drawn");
  }
  const canvas = figure.querySelector<HTMLElement>(".bnest-diagram-canvas");
  const summary = figure.querySelector<HTMLElement>(
    ".bnest-diagram-source > summary",
  );
  assertThat(canvas?.tabIndex === -1, "the picture's canvas is a tab stop");
  assertThat(summary?.tabIndex === -1, "the source summary is a tab stop");
  assertThat(row.tabIndex === -1, "the diagram message is the keyboard stop");
  assertThat(
    rovingInvariantHolds(activePage().elements.list),
    "the history lost its single tab stop",
  );
});

step("the clipboard holds the message as typed", async () => {
  await waitFor(
    () => device().clipboard.writes.length > 0,
    "the copied text",
    SETTLE_ATTEMPTS,
  );
  assertThat(
    device().clipboard.writes.at(-1) === typedBody(),
    `the clipboard holds ${JSON.stringify(device().clipboard.writes.at(-1))}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Replying to a message with a diagram quotes the typed Markdown as plain text
step("the reply quotes the typed message as plain text", async () => {
  await settledBody();
  const row = targetRow();
  const preview = row?.querySelector<HTMLElement>(
    '[data-role="family-chat-message-quote-preview"]',
  );
  assertThat(
    preview !== null && preview !== undefined,
    "the reply carries no quote preview",
  );
  // The server's quote preview collapses every run of whitespace (`Message.body_preview/1`), so the typed Markdown
  // is compared in that form: its characters, shown as plain text, with no drawing in the quote.
  const collapsed = typedBody().replaceAll(/\s+/gu, " ").trim();
  assertThat(
    preview?.textContent === collapsed && preview.children.length === 0,
    `the quote reads ${JSON.stringify(preview?.textContent)}`,
  );
});

step(
  "the drawn diagram sits on its own paper surface in the own bubble",
  async () => {
    const body = await settledBody();
    await waitFor(
      () => drawnFiguresIn(body).length > 0,
      "the diagram to be drawn",
      SETTLE_ATTEMPTS,
    );
    const surface = declaredDiagramBlock(".bnest-diagram");
    assertThat(
      surface.includes("background: var(--bnest-paper);"),
      "the figure has no paper surface",
    );
    assertThat(
      surface.includes("color: var(--bnest-ink);"),
      "the figure has no ink colour",
    );
    assertThat(
      surface.includes("border: 2px solid var(--bnest-ink-soft);"),
      "the figure has no border",
    );
  },
);

step("the diagram fits the message bubble", async () => {
  const body = await settledBody();
  await waitFor(
    () => drawnFiguresIn(body).length > 0,
    "the diagram to be drawn",
    SETTLE_ATTEMPTS,
  );
  const canvas = declaredDiagramBlock(CANVAS_SELECTOR);
  assertThat(
    canvas.includes("max-width: 100%;"),
    "the canvas is wider than its bubble",
  );
  assertThat(
    canvas.includes("overflow-x: auto;"),
    "the canvas does not scroll inside itself",
  );
  const picture = declaredDiagramBlock(PICTURE_SELECTOR);
  assertThat(
    picture.includes(PICTURE_WIDTH_RULE),
    "the picture is not limited to the bubble width",
  );
  const bubble = targetRow()?.querySelector<HTMLElement>(
    ".family-chat-message-bubble",
  );
  if (!bubble) {
    throw new Error("the message has no bubble");
  }
  assertThat(
    computedStyleOf(bubble).getPropertyValue("min-width") === "0",
    "the bubble does not allow shrinking",
  );
});

// A wide diagram: the picture keeps its readable width (never below 0.75 of its natural width, nor 30rem), so the
// canvas scrolls inside its own box instead of shrinking the text (ADR 004, Decision 5). The rendered widths are
// measured in Chromium (`bnest-app-fe-e2e`).
step("the diagram keeps a readable size", async () => {
  const body = await settledBody();
  await waitFor(
    () => drawnFiguresIn(body).length > 0,
    "the diagram to be drawn",
    SETTLE_ATTEMPTS,
  );
  const picture = declaredDiagramBlock(PICTURE_SELECTOR);
  assertThat(
    picture.includes(PICTURE_WIDTH_RULE),
    "the picture may shrink below its readable width",
  );
  assertThat(
    !picture.includes("min-width:"),
    "the picture still has a shrink-only minimum",
  );
});

step("the diagram scrolls inside its own box", async () => {
  const body = await settledBody();
  await waitFor(
    () => drawnFiguresIn(body).length > 0,
    "the diagram to be drawn",
    SETTLE_ATTEMPTS,
  );
  const canvas = declaredDiagramBlock(CANVAS_SELECTOR);
  assertThat(
    canvas.includes("overflow-x: auto;"),
    "the canvas does not scroll inside its own box",
  );
  assertThat(
    canvas.includes("max-width: 100%;"),
    "the canvas is wider than its bubble",
  );
});
