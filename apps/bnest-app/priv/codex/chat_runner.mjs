import { homedir } from "node:os";
import { readdir } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import readline from "node:readline";
import { pathToFileURL } from "node:url";
import { developerInstructions } from "./chat_instructions.mjs";

process.stdout.on("error", (error) => {
  if ("code" in error && error.code === "EPIPE") process.exit(0);
  throw error;
});

const workingDirectory = process.argv[2];
const model = process.argv[3];
const modelReasoningEffort = process.argv[4];
const resumedThreadId = process.argv[5];
const sandboxMode = process.argv[6];
// The host Codex CLI, when the Elixir port session found one on PATH. A missing binary arrives as an
// empty string and leaves the override unset, so the SDK uses its bundled CLI as before.
const systemCodexPath = process.argv[7];

if (
  !workingDirectory ||
  !model ||
  !modelReasoningEffort ||
  typeof sandboxMode !== "string" ||
  !["read-only", "workspace-write"].includes(sandboxMode)
) {
  throw new Error(
    "The Codex runner requires a working directory, model, reasoning effort, and allowed sandbox mode.",
  );
}

const { Codex } = await import(
  pathToFileURL(
    resolve(workingDirectory, "node_modules/@openai/codex-sdk/dist/index.js"),
  ).href
);
// Every turn of every thread, including resumed ones, starts a `codex exec` process with this developer instruction.
/** @type {{ config: { developer_instructions: string }, codexPathOverride?: string }} */
const codexOptions = {
  config: { developer_instructions: developerInstructions },
};

if (typeof systemCodexPath === "string" && systemCodexPath !== "") {
  codexOptions.codexPathOverride = systemCodexPath;
}

const codex = new Codex(codexOptions);
const threadOptions = {
  model,
  modelReasoningEffort,
  sandboxMode,
  approvalPolicy: "never",
  networkAccessEnabled: false,
  webSearchMode: "disabled",
  workingDirectory,
};
const thread = resumedThreadId
  ? codex.resumeThread(resumedThreadId, threadOptions)
  : codex.startThread(threadOptions);
let threadStarted = false;

/** @param {Record<string, unknown>} event */
const output = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

// The directory a Codex turn saves its generated images in (ADR 007, Decision 4): the Codex
// home's `generated_images/<thread_id>`, the same home the CLI itself uses. A listing that
// fails (no thread yet, no directory) is an empty set, never an error.
/** @param {string} threadId */
const generatedDir = (threadId) => {
  const home = process.env["CODEX_HOME"] || homedir();
  return resolve(home, "generated_images", threadId);
};

/** @param {string} threadId */
const listGenerated = async (threadId) => {
  try {
    return new Set(await readdir(generatedDir(threadId)));
  } catch {
    return new Set();
  }
};

/**
 * @param {string} type
 * @param {{ id?: unknown }} item
 * @param {unknown} text
 */
const outputPublicItem = (type, item, text) => {
  if (
    typeof item.id === "string" &&
    item.id.length > 0 &&
    typeof text === "string" &&
    text.trim().length > 0
  ) {
    output({ type, item_id: item.id, text });
  }
};

// The turn's input: the visitor's text when there is any, then each photo as a local image. A turn
// with no photos keeps the plain prompt, as it did before photos could be attached.
/**
 * @param {string} prompt
 * @param {string[]} images
 */
const turnInput = (prompt, images) => {
  if (images.length === 0) return prompt;
  return [
    ...(prompt.length > 0 ? [{ type: "text", text: prompt }] : []),
    ...images.map((path) => ({ type: "local_image", path })),
  ];
};

// Photos must be absolute paths: the runner never resolves a relative one against its directory.
/** @param {unknown} images */
const validImages = (images) =>
  Array.isArray(images) &&
  images.every((path) => typeof path === "string" && isAbsolute(path));

/**
 * The stream events this runner reads from the Codex SDK. Other event types
 * are ignored.
 * @typedef {{ type: "thread.started", thread_id: string }
 *   | { type: "item.started" | "item.updated" | "item.completed",
 *       item: { id?: string, type: string, text?: string } }
 *   | { type: "turn.completed" }
 *   | { type: "turn.failed", error: { message: string } }
 *   | { type: "error", message: string }} StreamEvent
 */

/**
 * The thread a turn writes to, and the generated files it started with.
 * @typedef {{ threadId: string | null, baseline: Set<string> }} TurnState
 */

// The files in `after` that `before` did not list, in lexical order.
/**
 * @param {Set<string>} after
 * @param {Set<string>} before
 */
const newGeneratedFiles = (after, before) =>
  [...after].filter((name) => !before.has(name)).toSorted();

/**
 * Writes the public output for one streamed event.
 * @param {StreamEvent} event
 * @param {TurnState} turn
 */
const relayEvent = async (event, turn) => {
  if (event.type === "thread.started") {
    threadStarted = true;
    turn.threadId = event.thread_id;
    turn.baseline = await listGenerated(event.thread_id);
    output({ type: "thread_started", thread_id: event.thread_id });
  } else if (
    (event.type === "item.started" ||
      event.type === "item.updated" ||
      event.type === "item.completed") &&
    event.item.type === "agent_message"
  ) {
    outputPublicItem("assistant_update", event.item, event.item.text);
  } else if (
    (event.type === "item.started" ||
      event.type === "item.updated" ||
      event.type === "item.completed") &&
    event.item.type === "reasoning"
  ) {
    outputPublicItem("reasoning_update", event.item, event.item.text);
  } else if (
    (event.type === "item.started" || event.type === "item.completed") &&
    event.item.type === "web_search"
  ) {
    outputPublicItem(
      "activity_update",
      event.item,
      event.type === "item.started"
        ? "Searching the web…"
        : "Finished searching the web.",
    );
  } else if (event.type === "turn.completed") {
    // Every image the turn saved that the listings can see, in lexical order, before the
    // completion itself: the transcript appends each file the reply did not reference.
    if (turn.threadId) {
      const after = await listGenerated(turn.threadId);
      for (const file of newGeneratedFiles(after, turn.baseline)) {
        output({ type: "image_generated", item_id: `generated-${file}`, file });
      }
    }

    output({ type: "turn_completed" });
  } else if (event.type === "turn.failed") {
    output({ type: "error", message: event.error.message });
  } else if (event.type === "error") {
    output({ type: "error", message: event.message });
  }
};

/**
 * @param {string} prompt
 * @param {string[]} images
 */
const runTurn = async (prompt, images) => {
  try {
    const { events } = await thread.runStreamed(turnInput(prompt, images));

    // The generated files the turn started with, per thread directory (ADR 007, Decision 4).
    // A resumed thread lists its directory at once; a fresh thread lists nothing until its
    // `thread.started` event names it.
    /** @type {TurnState} */
    const turn = { threadId: resumedThreadId || null, baseline: new Set() };
    if (turn.threadId) turn.baseline = await listGenerated(turn.threadId);

    for await (const event of events) {
      await relayEvent(event, turn);
    }
  } catch (error) {
    output({
      type: resumedThreadId && !threadStarted ? "resume_failed" : "error",
      message:
        error instanceof Error ? error.message : "Codex failed unexpectedly.",
    });
  }
};

const lines = readline.createInterface({ input: process.stdin });

for await (const line of lines) {
  try {
    const message = JSON.parse(line);

    const images = message.images ?? [];

    if (
      message.type === "prompt" &&
      typeof message.prompt === "string" &&
      validImages(images)
    ) {
      await runTurn(message.prompt, images);
    } else {
      output({
        type: "error",
        message: "The Codex runner received an invalid prompt.",
      });
    }
  } catch {
    output({
      type: "error",
      message: "The Codex runner received invalid JSON.",
    });
  }
}
