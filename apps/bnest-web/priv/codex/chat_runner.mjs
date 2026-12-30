import { homedir } from "node:os";
import { readdir } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { pathToFileURL } from "node:url";
import { developerInstructions } from "./chat_instructions.mjs";

// The command-line arguments start after the node binary and the script path.
const FIRST_ARGUMENT = 2;

process.stdout.on("error", (error) => {
  if ("code" in error && error.code === "EPIPE") {
    process.exit(0);
  }
  throw error;
});

const [
  workingDirectory,
  model,
  modelReasoningEffort,
  resumedThreadArgument,
  sandboxMode,
  // The host Codex CLI, when the Elixir port session found one on PATH. A missing binary arrives as an
  // empty string and leaves the override unset, so the SDK uses its bundled CLI as before.
  systemCodexPath,
] = process.argv.slice(FIRST_ARGUMENT);
// An empty thread id starts a fresh thread, as a missing one does.
const resumedThreadId =
  resumedThreadArgument === "" ? undefined : resumedThreadArgument;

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
 * One part of a turn's input: the prompt text, or a photo as a local image.
 * @typedef {{ text: string, type: "text" } | { path: string, type: "local_image" }} TurnPart
 */

/**
 * A turn's input: the plain prompt, or its parts.
 * @typedef {string | TurnPart[]} TurnInput
 */

/**
 * The part of the Codex SDK this runner uses. The SDK is loaded from the working directory at run time, so its
 * shape is checked when it loads.
 * @typedef {{ config: { developer_instructions: string }, codexPathOverride?: string }} CodexOptions
 * @typedef {{ approvalPolicy: string, model: string, modelReasoningEffort: string, networkAccessEnabled: boolean,
 *   sandboxMode: string, webSearchMode: string, workingDirectory: string }} ThreadOptions
 * @typedef {{ runStreamed: (input: TurnInput) => Promise<{ events: AsyncIterable<StreamEvent> }> }} CodexThread
 * @typedef {{ resumeThread: (id: string, options: ThreadOptions) => CodexThread,
 *   startThread: (options: ThreadOptions) => CodexThread }} CodexClient
 * @typedef {{ Codex: new (options: CodexOptions) => CodexClient }} CodexSdk
 */

/**
 * @param {unknown} value
 * @returns {value is CodexSdk}
 */
const isCodexSdk = (value) =>
  typeof value === "object" &&
  value !== null &&
  "Codex" in value &&
  typeof value.Codex === "function";

/** @type {unknown} */
const sdk = await import(
  pathToFileURL(
    path.resolve(
      workingDirectory,
      "node_modules/@openai/codex-sdk/dist/index.js",
    ),
  ).href
);
if (!isCodexSdk(sdk)) {
  throw new TypeError(
    "The Codex SDK in the working directory has no Codex class.",
  );
}
const { Codex } = sdk;
// Every turn of every thread, including resumed ones, starts a `codex exec` process with this developer instruction.
/** @type {CodexOptions} */
const codexOptions = {
  config: { developer_instructions: developerInstructions },
};

if (typeof systemCodexPath === "string" && systemCodexPath !== "") {
  codexOptions.codexPathOverride = systemCodexPath;
}

const codex = new Codex(codexOptions);
/** @type {ThreadOptions} */
const threadOptions = {
  approvalPolicy: "never",
  model,
  modelReasoningEffort,
  networkAccessEnabled: false,
  sandboxMode,
  webSearchMode: "disabled",
  workingDirectory,
};
const thread = resumedThreadId
  ? codex.resumeThread(resumedThreadId, threadOptions)
  : codex.startThread(threadOptions);
let threadStarted = false;

/**
 * @param {Record<string, unknown>} event
 * @returns {boolean}
 */
const output = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

// The directory a Codex turn saves its generated images in (ADR 007, Decision 4): the Codex
// home's `generated_images/<thread_id>`, the same home the CLI itself uses. A listing that
// fails (no thread yet, no directory) is an empty set, never an error.
/**
 * @param {string} threadId
 * @returns {string}
 */
const generatedDir = (threadId) => {
  const { CODEX_HOME: codexHome } = process.env;
  const home =
    codexHome === undefined || codexHome === "" ? homedir() : codexHome;
  return path.resolve(home, "generated_images", threadId);
};

/**
 * @param {string} threadId
 * @returns {Promise<Set<string>>}
 */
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
    output({ item_id: item.id, text, type });
  }
};

/**
 * @param {string} imagePath
 * @returns {TurnPart}
 */
const localImage = (imagePath) => ({ path: imagePath, type: "local_image" });

// The turn's input: the visitor's text when there is any, then each photo as a local image. A turn
// with no photos keeps the plain prompt, as it did before photos could be attached.
/**
 * @param {string} prompt
 * @param {string[]} images
 * @returns {TurnInput}
 */
const turnInput = (prompt, images) => {
  if (images.length === 0) {
    return prompt;
  }
  /** @type {TurnPart[]} */
  const text = prompt.length > 0 ? [{ text: prompt, type: "text" }] : [];
  return [...text, ...images.map((imagePath) => localImage(imagePath))];
};

// Photos must be absolute paths: the runner never resolves a relative one against its directory.
/**
 * @param {unknown} images
 * @returns {images is string[]}
 */
const validImages = (images) =>
  Array.isArray(images) &&
  images.every(
    (imagePath) => typeof imagePath === "string" && path.isAbsolute(imagePath),
  );

/**
 * The thread a turn writes to, and the generated files it started with.
 * @typedef {{ threadId: string | null, baseline: Set<string> }} TurnState
 */

// The files in `after` that `before` did not list, in lexical order.
/**
 * @param {Set<string>} after
 * @param {Set<string>} before
 * @returns {string[]}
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
    output({ thread_id: event.thread_id, type: "thread_started" });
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
        output({ file, item_id: `generated-${file}`, type: "image_generated" });
      }
    }

    output({ type: "turn_completed" });
  } else if (event.type === "turn.failed") {
    output({ message: event.error.message, type: "error" });
  } else if (event.type === "error") {
    output({ message: event.message, type: "error" });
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
    const turn = { baseline: new Set(), threadId: resumedThreadId ?? null };
    if (turn.threadId) {
      turn.baseline = await listGenerated(turn.threadId);
    }

    for await (const event of events) {
      await relayEvent(event, turn);
    }
  } catch (error) {
    output({
      message:
        error instanceof Error ? error.message : "Codex failed unexpectedly.",
      type: resumedThreadId && !threadStarted ? "resume_failed" : "error",
    });
  }
};

/**
 * The prompt and photos a runner message carries, or null when it is not a valid prompt. Reading a field of a JSON
 * null throws, so a null line reports invalid JSON, as it always has.
 * @param {unknown} message
 * @returns {{ prompt: string, images: string[] } | null}
 */
const readPrompt = (message) => {
  if (message === null) {
    throw new TypeError("The Codex runner received a null message.");
  }
  if (typeof message !== "object") {
    return null;
  }
  const images = "images" in message ? (message.images ?? []) : [];
  if (
    "type" in message &&
    message.type === "prompt" &&
    "prompt" in message &&
    typeof message.prompt === "string" &&
    validImages(images)
  ) {
    return { images, prompt: message.prompt };
  }
  return null;
};

const lines = readline.createInterface({ input: process.stdin });

for await (const line of lines) {
  try {
    const request = readPrompt(JSON.parse(line));

    if (request === null) {
      output({
        message: "The Codex runner received an invalid prompt.",
        type: "error",
      });
    } else {
      await runTurn(request.prompt, request.images);
    }
  } catch {
    output({
      message: "The Codex runner received invalid JSON.",
      type: "error",
    });
  }
}
