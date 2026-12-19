import { asDouble } from "../support/boundary";
import {
  activePage,
  device,
  otherMember,
  post,
  rowFor,
  sendThroughComposer,
  setDiagramEngineAvailable,
  waitFor,
} from "./support/browser_room";
import { remember } from "./support/scenario_memory";
import {
  holdDiagramEngine,
  releaseDiagramEngine,
} from "../support/fake_diagram_engine";
import { declarationsFor, lengthPx, resolveVars } from "../support/shipped_css";
import type { Environment } from "../support/shipped_css";
import {
  SETTLE_ATTEMPTS,
  bodyOf,
  diagramBody,
  drawnFiguresIn,
  assertThat,
  fenceSourcesOf,
  labelledFigureIn,
  messageListWidthPx,
  nameTarget,
  settledBody,
  sourcesShownIn,
  step,
  typedBody,
} from "./family_chat_diagrams_support";

/** A percentage of a whole. */
const PERCENT = 100;
/** The least share of the message list a diagram bubble may take. */
const DIAGRAM_MIN_SHARE = 0.8;

step(
  "the diagram bubble takes at least 80 percent of the message list width",
  () => {
    // A message with a diagram takes the shared diagram share of the list (chat_shared.css), and its bubble is that
    // less the avatar and the gap beside it. The measured width is the Playwright adapter's.
    const { viewport } = device();
    const env: Environment = {
      coarse: false,
      height: viewport.height,
      width: viewport.width,
    };
    // oxlint-disable-next-line unicorn/prefer-number-coercion -- parseFloat reads the number in a CSS length such as "12px"; Number would reject the unit
    const share = Number.parseFloat(
      resolveVars(
        declarationsFor(".family-chat-message:has(.bnest-diagram-canvas)", env)[
          "width"
        ] ?? "",
      ),
    );
    assertThat(
      Number.isFinite(share),
      "the diagram message has no share of the list",
    );
    const avatar = lengthPx(
      declarationsFor(".family-chat-message-avatar", env)["width"] ?? "",
      env,
    );
    const gap = lengthPx(
      declarationsFor(".family-chat-message", env)["column-gap"] ?? "",
      env,
    );
    const list = messageListWidthPx(env);
    const bubble = (share / PERCENT) * list - avatar - gap;
    assertThat(
      bubble / list >= DIAGRAM_MIN_SHARE,
      `the diagram bubble is ${Math.round((PERCENT * bubble) / list)}% of a ${list.toFixed(0)} px list`,
    );
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Hostile diagram text in a message is inert
step("{word} has sent this family chat message:", (sender, body) => {
  nameTarget(post({ body, sender: otherMember(sender) }).id, body);
});

step("{word} has sent the diagram message {string}", (sender, kind) => {
  const body = diagramBody(kind);
  nameTarget(post({ body, sender: otherMember(sender) }).id, body);
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A Codex diagram stays as source when the diagram engine cannot load
step("the diagram engine cannot be loaded", () => {
  setDiagramEngineAvailable(false);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Keyboard focus stays in a diagram's message when its picture replaces the source
step("the diagram engine is held until the visitor releases it", () => {
  holdDiagramEngine();
});

step("the visitor releases the diagram engine", () => {
  releaseDiagramEngine();
});

step(
  "{word} has sent {int} family chat messages after that",
  (sender, count) => {
    for (let index = 0; index < Number(count); index += 1) {
      post({ body: `Later note ${index}`, sender: otherMember(sender) });
    }
  },
);

step("keyboard focus is inside the keyboard stop message", () => {
  const { document } = activePage();
  const message = document.activeElement?.closest(
    '[data-role="family-chat-message"]',
  );
  if (message?.getAttribute("tabindex") !== "0") {
    throw new Error("keyboard focus is not inside the keyboard stop message");
  }
});

step(
  "{word} sends this family chat message while the visitor watches:",
  async (sender, body) => {
    const message = post({ body, sender: otherMember(sender) });
    nameTarget(message.id, body);
    await waitFor(
      () => rowFor(message.id) !== null,
      "the live message to reach the room",
      SETTLE_ATTEMPTS,
    );
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A narrow diagram is readable on the own message bubble and fits a 320 px message
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A wide diagram keeps a readable size and scrolls inside its own box at 320 px
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A wide diagram in a message uses most of a desktop column
step("the visitor sends this family chat message:", async (body) => {
  const id = await sendThroughComposer(body);
  if (id === null) {
    throw new Error("the room refused to queue the message");
  }
  remember("clientMessageId", id);
  remember("typedBody", body);
});

// --- Then: what the room drew, showed, and offered -------------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A diagram that arrives live is drawn
step("the message shows a diagram labelled {string}", async (label) => {
  await waitFor(
    () => {
      const body = bodyOf();
      return body !== null && labelledFigureIn(body, label) !== undefined;
    },
    `a drawn diagram labelled ${label}`,
    SETTLE_ATTEMPTS,
  );
});

step("the message shows the note {string}", async (note) => {
  await settledBody();
  await waitFor(
    () => (bodyOf()?.textContent ?? "").includes(note),
    `the note ${JSON.stringify(note)}`,
    SETTLE_ATTEMPTS,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A committed message with a mermaid flowchart shows a diagram
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A diagram with a syntax error stays visible as source with a note
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: An oversized, unsupported or surplus diagram in a message stays as source
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A diagram stays as source when the diagram engine cannot load
step("the message keeps its diagram source as text", async () => {
  const expected = fenceSourcesOf(typedBody());
  assertThat(expected.length > 0, "the typed message holds no mermaid fence");
  await waitFor(
    () => {
      const body = bodyOf();
      if (body === null) {
        return false;
      }
      const shown = sourcesShownIn(body);
      return expected.every((source) =>
        shown.includes(source.replace(/\s+$/u, "")),
      );
    },
    "every diagram source to be shown as text",
    SETTLE_ATTEMPTS,
  );
});

step(
  "the message shows the diagram source as typed text with no drawing",
  async () => {
    const body = await settledBody(false);
    assertThat(
      body.dataset["bodyFormat"] === "text",
      `the body is ${String(body.dataset["bodyFormat"])}, not text`,
    );
    assertThat(
      body.textContent === typedBody(),
      `the body reads ${JSON.stringify(body.textContent)}`,
    );
    assertThat(
      body.querySelector("figure, pre") === null,
      "a pending message holds a drawing",
    );
  },
);

step("the message shows {int} drawn diagrams", async (count) => {
  await waitFor(
    () => bodyOf()?.querySelector('pre[data-bnest-diagram="mermaid"]') === null,
    "every marked diagram to be settled",
    SETTLE_ATTEMPTS,
  );
  const body = await settledBody();
  const drawn = drawnFiguresIn(body).length;
  assertThat(drawn === Number(count), `${drawn} drawn diagrams, not ${count}`);
});

step("no script from the message runs", async () => {
  const body = await settledBody();
  assertThat(
    body.querySelector("script") === null,
    "the message holds a script element",
  );
  for (const element of [body, ...body.querySelectorAll("*")]) {
    for (const name of element.getAttributeNames()) {
      assertThat(
        !name.startsWith("on"),
        `${element.tagName} has the attribute ${name}`,
      );
    }
  }
  const page = asDouble<Record<string, unknown>>(activePage().window);
  assertThat(
    page["bnestDiagramCanary"] === undefined,
    "the diagram text ran script",
  );
});
