// Transport only: each physical destination owns the decision returned by its endpoint.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { normalize, record } from "./agent-policy-normalize.mjs";

export {
  normalize,
  physicalPath,
  repositoryRoot,
} from "./agent-policy-normalize.mjs";
export {
  normalizeEndpointInvocation,
  normalizeMemoryTargets,
} from "./agent-policy-memory.mjs";

/** @typedef {Record<string, unknown>} Dict */

/** @type {Set<unknown>} */
const decisionKinds = new Set(["deny", "allow", "ask"]);
/** @type {Set<unknown>} */
const scopeNames = new Set(["global", "external", "local"]);
/** @type {Set<unknown>} */
const harnessNames = new Set(["claude", "codex", "opencode", "commandcode"]);
/** @type {Set<unknown>} */
const commandCodeNative = new Set([
  "shell_command",
  "read_file",
  "read_multiple_files",
  "read_directory",
  "write_file",
  "edit_file",
  "grep",
  "glob",
]);

/**
 * @param {string} reason
 * @returns {Dict}
 */
export function denial(reason) {
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: reason,
    },
  };
}

/**
 * Native server keys preserve double separators; installed Serena names have single-underscore words.
 * @param {unknown} name
 * @returns {boolean}
 */
export function isSerenaTool(name) {
  return /^mcp__serena__[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*$/u.test(String(name));
}

/**
 * @param {string} root
 * @param {unknown} harness
 * @param {unknown} nativeTool
 * @returns {boolean}
 */
export function hasLocalBinding(root, harness, nativeTool) {
  if (!root || !existsSync(join(root, "scripts/agent-policy-hook.sh")))
    return false;
  // Command Code's native shell/file families defer locally; MCP uses the global mod.
  if (harness === "commandcode" && !commandCodeNative.has(nativeTool))
    return false;
  /** @type {Record<string, string[]>} */
  const bindings = {
    claude: [".claude/settings.json"],
    codex: [".codex/hooks.json"],
    opencode: [".opencode/plugins/agent-policy.ts"],
    commandcode: [".commandcode/settings.json"],
  };
  return (bindings[String(harness)] ?? []).some((path) => {
    try {
      const text = readFileSync(join(root, path), "utf8");
      if (path.endsWith(".json")) JSON.parse(text);
      return (
        /agent-policy-(?:router|hook)|run-policy-hook\.sh[^\n]*agent-policy/u.test(
          text,
        ) ||
        (harness === "opencode" && /agent-policy-client\.ts/u.test(text))
      );
    } catch {
      return false;
    }
  });
}

/**
 * @param {string} stdout
 * @returns {Dict | undefined}
 */
function parseDecision(stdout) {
  try {
    const decision = record(JSON.parse(stdout));
    const output = record(decision["hookSpecificOutput"]);
    if (
      output["hookEventName"] !== "PreToolUse" ||
      !decisionKinds.has(output["permissionDecision"])
    ) {
      throw new Error("Invalid decision");
    }
    return output["permissionDecision"] === "deny" ||
      output["permissionDecision"] === "ask"
      ? decision
      : undefined;
  } catch {
    return denial(
      "Destination policy returned an invalid decision; tool refused.",
    );
  }
}

/**
 * The endpoint call is synchronous; the Promise contract lives in route and evaluateDestinations.
 * @param {string} root
 * @param {unknown} payload
 * @param {{ harness?: string | undefined }} [options]
 * @returns {Dict | undefined}
 */
export function evaluateEndpoint(root, payload, { harness } = {}) {
  const endpoint = join(root, "scripts/agent-policy-hook.sh");
  if (!existsSync(endpoint)) {
    return existsSync(join(root, ".agents/agent-policy.json"))
      ? denial("Destination policy endpoint is unavailable; tool refused.")
      : undefined;
  }
  const result = spawnSync(
    "bash",
    [endpoint, ...(harness === undefined ? [] : ["--harness", harness])],
    {
      cwd: root,
      input: JSON.stringify(payload),
      encoding: "utf8",
      timeout: 10000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, CLAUDE_PROJECT_DIR: root },
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  if (result.error || result.status !== 0)
    return denial("Destination policy endpoint failed; tool refused.");
  return result.stdout.trim() ? parseDecision(result.stdout) : undefined;
}

/**
 * @param {Dict[]} calls
 * @param {{ harness?: string | undefined }} [options]
 * @returns {Promise<Dict | undefined>}
 */
export async function evaluateDestinations(calls, { harness } = {}) {
  const memory = calls.some((call) => call["version"] === 2);
  if (
    memory &&
    calls.some(
      (call) => call["version"] !== 2 || call["transport"] !== "serena-memory",
    )
  )
    return denial("Invalid mixed memory invocation batch; tool refused.");
  /** @type {Map<string, Dict[]>} */
  const roots = new Map();
  const seen = new Set();
  for (const call of calls) {
    if (!call["repo_root"]) continue;
    const root = String(call["repo_root"]);
    const key = `${root}\0${call["target_kind"] ?? ""}\0${call["target_path"] ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const list = roots.get(root) ?? [];
    roots.set(root, list);
    list.push(call);
  }
  /** @type {Dict | undefined} */
  let decision;
  for (const [root, targets] of roots) {
    const payload = memory
      ? { version: 2, transport: "serena-memory", invocations: targets }
      : targets.length === 1
        ? targets[0]
        : { version: 1, invocations: targets };
    // Endpoints run one at a time so the first deny or ask decision stops later roots.
    // oxlint-disable-next-line eslint/no-await-in-loop -- sequential endpoint calls must short-circuit on the first decision
    decision = await evaluateEndpoint(root, payload, { harness });
    if (decision) break;
  }
  return decision;
}

/**
 * @param {Dict[]} calls
 * @param {string} scope
 * @param {string | undefined} harness
 * @returns {Dict[]}
 */
function selectCalls(calls, scope, harness) {
  const sessionRoot = calls[0]?.["session_root"];
  const owner = typeof sessionRoot === "string" ? sessionRoot : undefined;
  return calls.filter((call) => {
    if (!call["repo_root"]) return false;
    // A native local binding owns only its physical checkout; the global transport handles B.
    if (scope === "local" && call["repo_root"] !== owner) return false;
    if (
      scope === "external" &&
      call["repo_root"] === owner &&
      hasLocalBinding(owner, harness, call["native_tool_name"])
    )
      return false;
    return true;
  });
}

/**
 * @param {unknown} payload
 * @param {{ scope?: string | undefined, harness?: string | undefined, startupCwd?: string | undefined }} [options]
 * @returns {Promise<Dict | undefined>}
 */
export async function route(
  payload,
  { scope = "global", harness, startupCwd = process.cwd() } = {},
) {
  try {
    if (!scopeNames.has(scope)) throw new Error("Invalid scope");
    if (harness !== undefined && !harnessNames.has(harness))
      throw new Error("Invalid harness");
    const calls = normalize(payload, startupCwd);
    return harness !== "opencode" &&
      isSerenaTool(calls[0]?.["native_tool_name"])
      ? undefined
      : await evaluateDestinations(selectCalls(calls, scope, harness), {
          harness,
        });
  } catch {
    return denial(
      "Policy router could not normalize this invocation; tool refused.",
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  /** @type {unknown} */
  let result;
  try {
    const args = process.argv.slice(2);
    /** @type {Record<string, string>} */
    const options = {};
    for (let i = 0; i < args.length; i += 2) {
      const flag = args[i] ?? "";
      const value = args[i + 1];
      if (!["--scope", "--harness", "--session-cwd"].includes(flag) || !value)
        throw new Error("Invalid option");
      options[flag === "--session-cwd" ? "startupCwd" : flag.slice(2)] = value;
    }
    result = await route(JSON.parse(readFileSync(0, "utf8")), options);
  } catch {
    result = denial("Policy router received invalid input; tool refused.");
  }
  if (result) process.stdout.write(`${JSON.stringify(result)}\n`);
}
