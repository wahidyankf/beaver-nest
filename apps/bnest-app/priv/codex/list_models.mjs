import { spawn } from "node:child_process";
import readline from "node:readline";

// The command-line arguments start after the node binary and the script path.
const FIRST_ARGUMENT = 2;
// Model discovery gives up when the app server has not answered within this time.
const DISCOVERY_TIMEOUT_MS = 15_000;
// The id of the initialize request, the first request sent.
const INITIALIZE_ID = 1;
// The most models one model/list page returns.
const MODELS_PER_PAGE = 100;

// The host Codex CLI, resolved past the npm shim by the Elixir caller. An empty string keeps
// the previous behaviour of spawning `codex` from PATH, which every fixture runner relies on.
const [systemCodexPath] = process.argv.slice(FIRST_ARGUMENT);
const codexCommand =
  typeof systemCodexPath === "string" && systemCodexPath !== ""
    ? systemCodexPath
    : "codex";

const child = spawn(codexCommand, ["app-server"], {
  stdio: ["pipe", "pipe", "pipe"],
});
const lines = readline.createInterface({ input: child.stdout });
child.stderr.resume();
let settled = false;
let nextId = INITIALIZE_ID;
/** @type {number | undefined} */
let pendingId;
/** @type {Array<Record<string, unknown>>} */
const models = [];
/**
 * The discovery deadline. Finish and fail clear it once the result is settled.
 * @type {{ timer?: NodeJS.Timeout }}
 */
const deadline = {};

/** @param {unknown} result */
const finish = (result) => {
  if (settled) {
    return;
  }
  settled = true;
  clearTimeout(deadline.timer);
  child.kill();
  process.stdout.write(`${JSON.stringify(result)}\n`);
};

/** @param {string} message */
const fail = (message) => {
  if (settled) {
    return;
  }
  settled = true;
  clearTimeout(deadline.timer);
  child.kill();
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
};

/**
 * @param {unknown} message
 * @returns {boolean}
 */
const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);

/** @param {string} [cursor] */
const requestModels = (cursor) => {
  pendingId = ++nextId;
  /** @type {{ includeHidden: boolean, limit: number, cursor?: string }} */
  const params = { includeHidden: false, limit: MODELS_PER_PAGE };
  if (cursor) {
    params.cursor = cursor;
  }
  send({ id: pendingId, method: "model/list", params });
};

deadline.timer = setTimeout(
  () => fail("Codex model discovery timed out."),
  DISCOVERY_TIMEOUT_MS,
);

child.once("error", () => fail("Codex could not be started."));
child.once("exit", (status) => {
  if (!settled) {
    fail(`Codex model discovery exited with status ${status}.`);
  }
});

send({
  id: nextId,
  method: "initialize",
  params: {
    capabilities: { experimentalApi: true },
    clientInfo: { name: "beaver-nest", version: "0.1.0" },
  },
});

/**
 * One model as the Codex app server sends it. Every field is optional on the
 * wire, so each is checked before use.
 * @typedef {{
 *   id?: string,
 *   displayName?: string,
 *   defaultReasoningEffort?: string,
 *   supportedReasoningEfforts?: Array<{ reasoningEffort?: string }>,
 *   isDefault?: boolean,
 * }} WireModel
 */

/**
 * One message from the app server.
 * @typedef {{ id?: number, result?: { data?: WireModel[], nextCursor?: string }, error?: unknown }} WireMessage
 */

/**
 * Any JSON object is read as a message; each field is checked before use.
 * @param {unknown} value
 * @returns {value is WireMessage}
 */
const isWireMessage = (value) => typeof value === "object" && value !== null;

/**
 * @param {WireModel} model
 * @returns {Record<string, unknown>}
 */
const publicModel = (model) => ({
  default_reasoning_effort: model.defaultReasoningEffort,
  display_name: model.displayName,
  id: model.id,
  is_default: model.isDefault === true,
  supported_reasoning_efforts: Array.isArray(model.supportedReasoningEfforts)
    ? model.supportedReasoningEfforts.map((effort) => effort.reasoningEffort)
    : [],
});

for await (const line of lines) {
  /** @type {unknown} */
  let message;

  try {
    message = JSON.parse(line);
  } catch {
    continue;
  }

  if (!isWireMessage(message)) {
    continue;
  }

  if (message.id === INITIALIZE_ID && message.result) {
    send({ method: "initialized", params: {} });
    requestModels();
  } else if (message.id === pendingId && message.result) {
    const page = Array.isArray(message.result.data) ? message.result.data : [];
    for (const model of page) {
      models.push(publicModel(model));
    }

    if (message.result.nextCursor) {
      requestModels(message.result.nextCursor);
    } else {
      finish(models);
    }
  } else if (message.id && message.error) {
    fail("Codex rejected model discovery.");
  }
}
