import { readFileSync } from "node:fs";
import readline from "node:readline";
import { holdMsFor } from "./codex_fixture_hold.mjs";

// The command-line arguments start after the node binary and the script path.
const FIRST_ARGUMENT = 2;
// The thread id carries the process id in hexadecimal.
const HEX_RADIX = 16;
// Every answered turn waits this long before its first event.
const TURN_DELAY_MS = 750;
// The progress turn waits this long between its reasoning, answer, and completion events.
const PROGRESS_STEP_MS = 500;
// The default reply waits this long between its prefix and its full text.
const DEFAULT_REPLY_HOLD_MS = 50;
// The exit status of a runner that is gone before it answers.
const RUNNER_GONE_STATUS = 3;

/**
 * One canned reply: the prefix the page shows first, then the full text after `holdMs`.
 * @typedef {{ holdMs?: number, prefix?: string, text?: string }} Reply
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isRecord = (value) => typeof value === "object" && value !== null;

/**
 * @param {unknown} value
 * @returns {value is Reply}
 */
const isReply = (value) => {
  if (!isRecord(value)) {
    return false;
  }
  const { holdMs, prefix, text } = value;
  return (
    (holdMs === undefined || typeof holdMs === "number") &&
    (prefix === undefined || typeof prefix === "string") &&
    (text === undefined || typeof text === "string")
  );
};

/**
 * Reads the canned replies by prompt. A file that is not a JSON object has no replies.
 * @param {string} text
 * @returns {Map<string, Reply>}
 */
const readReplies = (text) => {
  /** @type {unknown} */
  const parsed = JSON.parse(text);
  /** @type {Map<string, Reply>} */
  const byPrompt = new Map();
  if (isRecord(parsed)) {
    for (const [prompt, reply] of Object.entries(parsed)) {
      if (isReply(reply)) {
        byPrompt.set(prompt, reply);
      }
    }
  }
  return byPrompt;
};

// The canned replies, shared with `BnestApp.Test.CodexFixtureConversation`: a prefix the page shows
// first, then the full text after `holdMs`.
const replies = readReplies(
  readFileSync(new URL("codex_fixture_replies.json", import.meta.url), "utf8"),
);

process.stdout.on("error", (error) => {
  if ("code" in error && error.code === "EPIPE") {
    process.exit(0);
  }
  throw error;
});

/**
 * @param {Record<string, unknown>} event
 * @returns {boolean}
 */
const output = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
const pause = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * The prompt and photos a runner message carries, or null for any other message. Reading a field of a JSON null
 * throws, as it always has.
 * @param {unknown} message
 * @returns {{ prompt: string, images: unknown } | null}
 */
const readPrompt = (message) => {
  if (message === null) {
    throw new TypeError("The fixture runner received a null message.");
  }
  if (!isRecord(message)) {
    return null;
  }
  const { images, prompt, type } = message;
  return type === "prompt" && typeof prompt === "string"
    ? { images, prompt }
    : null;
};

const lines = readline.createInterface({ input: process.stdin });
// Held only on the primary slot of the deployment scenario. A reconnect resend of any other prompt is answered there.
const deploymentHeldPrompts = new Set(["Resume after deployment"]);
// After a live socket drop the server resends the turn as this continuation. Its reply is held on the primary, so a
// test can observe the resumed reply while it still streams (`holdMsFor`, codex_fixture_hold.mjs).
/** @type {string[]} */
const prompts = [];
const [, model, reasoningEffort, resumedThreadId, sandboxMode] =
  process.argv.slice(FIRST_ARGUMENT);
const { BNEST_DEPLOY_SLOT: deploySlot } = process.env;
// A thread id the strict generated-image name rule accepts (hex and hyphens
// only, with a hyphen): the process id in hex keeps one runner's thread
// distinct from another's. A `fixture-<pid>` thread renders no image because
// `GeneratedImage.reference/2` refuses it and the reply keeps the reference
// as text instead of an inline image.
const newThreadId = `9f1e4a2b-${process.pid.toString(HEX_RADIX)}`;
const expectedSettings = new Map([
  ["After model switch", ["gpt-6-luna", "high"]],
  ["After effort switch", ["gpt-6.1-terra", "high"]],
  ["After reload", ["gpt-6-luna", "high"]],
  ["Fresh start", ["gpt-6-luna", "high"]],
]);

if (
  typeof sandboxMode !== "string" ||
  !["read-only", "workspace-write"].includes(sandboxMode)
) {
  throw new Error("Fixture runner received an invalid sandbox mode.");
}

// A Codex runner that has gone away: resuming this thread exits before reading any prompt,
// so the session holding it must refuse the next prompt itself.
if (resumedThreadId === "closed-thread") {
  process.exit(0);
}

for await (const line of lines) {
  const message = readPrompt(JSON.parse(line));

  if (message !== null) {
    if (resumedThreadId === "unavailable-thread") {
      output({
        message: "Fixture Codex thread is unavailable.",
        type: "resume_failed",
      });
      continue;
    }

    // A resume failure whose message carries transport noise: the session must strip the
    // `rmcp::` line before the owner sees it, leaving only the genuine failure.
    if (resumedThreadId === "noisy-thread") {
      output({
        message:
          "ERROR rmcp::transport::worker: worker quit with fatal: AuthRequired(MCP server `foo` requires login)\nFixture Codex thread is unavailable.",
        type: "resume_failed",
      });
      continue;
    }

    if (
      message.prompt === "Remember me" &&
      !prompts.includes("Hello, Beaver Nest")
    ) {
      output({
        message: "Fixture conversation was not preserved.",
        type: "error",
      });
      continue;
    }

    if (message.prompt === "After reload" && !resumedThreadId) {
      output({
        message: "Fixture Codex thread was not resumed.",
        type: "error",
      });
      continue;
    }

    const expected = expectedSettings.get(message.prompt);

    if (
      expected &&
      (model !== expected[0] || reasoningEffort !== expected[1])
    ) {
      output({
        message: "Fixture selected model or effort was not applied.",
        type: "error",
      });
      continue;
    }

    if (
      ["After model switch", "After effort switch"].includes(message.prompt) &&
      !resumedThreadId
    ) {
      output({
        message: "Fixture runtime setting switch started a new Codex thread.",
        type: "error",
      });
      continue;
    }

    if (message.prompt === "Fresh start" && resumedThreadId) {
      output({
        message: "Fixture Codex thread was not cleared.",
        type: "error",
      });
      continue;
    }

    prompts.push(message.prompt);
    output({
      thread_id:
        resumedThreadId === undefined || resumedThreadId === ""
          ? newThreadId
          : resumedThreadId,
      type: "thread_started",
    });

    // The primary slot never finishes these turns, so only the turn a deployed candidate
    // resends can answer them.
    if (deploymentHeldPrompts.has(message.prompt) && deploySlot === "blue") {
      continue;
    }

    await pause(TURN_DELAY_MS);

    if (message.prompt === "Please fail this turn") {
      output({ message: "Turn failed.", type: "error" });
      continue;
    }

    // A runner that is gone before it answers: the session reports the exit
    // status to its owner, which shows one fixed line and frees the composer.
    if (message.prompt === "Exit the runner") {
      process.exit(RUNNER_GONE_STATUS);
    }

    // A runner that prints a line which is not JSON, or JSON of an unknown
    // event: the session reports invalid data to its owner, which shows one
    // fixed line and frees the composer.
    if (message.prompt === "Return invalid runner data") {
      process.stdout.write("this line is not runner JSON\n");
      output({ type: "turn_completed" });
      continue;
    }

    // A host plugin MCP server that is not logged in prints transport noise to the runner's
    // stderr, and the SDK embeds it in the turn error. The session must strip those lines
    // before the owner sees them; only the genuine error lines survive.
    if (message.prompt === "Please fail with transport noise") {
      output({
        message:
          "ERROR rmcp::transport::worker: worker quit with fatal: AuthRequired(MCP server `foo` requires login)\nAuthRequired: sign-in required for the model provider\nTurn failed.",
        type: "error",
      });
      continue;
    }

    // A turn that saves a generated image the reply never references (ADR 007, Decision 4):
    // the runner's directory diff emits the fallback event the transcript appends.
    if (message.prompt === "Generate an image without a reference") {
      output({
        item_id: "fixture-image",
        text: "Here is your image.",
        type: "assistant_update",
      });
      output({
        file: "exec-fixture-image.png",
        item_id: "generated-exec-fixture-image.png",
        type: "image_generated",
      });
      output({ type: "turn_completed" });
      continue;
    }

    if (message.prompt === "Show progress") {
      output({
        item_id: "fixture-reasoning",
        text: "Fixture reasoning summary",
        type: "reasoning_update",
      });
      // Preserve the real event boundary so the public progress state is observable
      // before the final answer closes the streaming disclosure.
      await pause(PROGRESS_STEP_MS);
      output({
        item_id: "fixture-progress",
        text: "Fixture progress",
        type: "assistant_update",
      });
      output({
        item_id: "fixture-final",
        text: "Fixture final answer",
        type: "assistant_update",
      });
      await pause(PROGRESS_STEP_MS);
      output({ type: "turn_completed" });
      continue;
    }

    if (message.prompt === "Report sandbox mode") {
      output({
        item_id: "fixture-sandbox-mode",
        text: `Fixture sandbox: ${sandboxMode}`,
        type: "assistant_update",
      });
      output({ type: "turn_completed" });
      continue;
    }

    // The prefix stays on screen for `holdMs`, so a test can observe a reply that is still streaming.
    // A turn with photos answers with how many the runner received, so a test can check the bridge.
    if (Array.isArray(message.images) && message.images.length > 0) {
      output({
        item_id: "fixture-images",
        text: "Fixture images",
        type: "assistant_update",
      });
      await new Promise((resolve) => {
        setTimeout(
          resolve,
          holdMsFor(
            message.prompt,
            { prefix: "Fixture images", text: "" },
            deploySlot,
          ),
        );
      });
      output({
        item_id: "fixture-images",
        text: `Fixture images: ${message.images.length}`,
        type: "assistant_update",
      });
      output({ type: "turn_completed" });
      continue;
    }

    const reply = replies.get(message.prompt);
    if (reply !== undefined) {
      const holdMs = holdMsFor(message.prompt, reply, deploySlot);
      output({
        item_id: "fixture-reply",
        text: reply.prefix,
        type: "assistant_update",
      });
      await new Promise((resolve) => {
        setTimeout(resolve, holdMs);
      });
      output({
        item_id: "fixture-reply",
        text: reply.text,
        type: "assistant_update",
      });
      output({ type: "turn_completed" });
      continue;
    }

    output({
      item_id: "fixture-answer",
      text: "Fixture response",
      type: "assistant_update",
    });
    await pause(DEFAULT_REPLY_HOLD_MS);
    output({
      item_id: "fixture-answer",
      text: "Fixture response complete.",
      type: "assistant_update",
    });
    output({ type: "turn_completed" });
  }
}
