// This repository endpoint owns secret classification. Global transports never import this module.
import { readFileSync, existsSync, realpathSync } from "node:fs";
import { resolve, relative, dirname, basename } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * @typedef {{ command?: unknown, workdir?: string, file_path?: unknown, path?: unknown, relative_path?: unknown, include_ignored_files?: unknown }} ToolInput
 * @typedef {{ tool_name: string, tool_input: ToolInput, requested_path?: unknown, target_path?: unknown }} Invocation
 * @typedef {{ protected_paths: string[], allowed_paths: string[] }} Policy
 */

/**
 * @param {string} reason
 */
function deny(reason) {
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: reason,
    },
  };
}

/**
 * @param {string} glob
 * @returns {RegExp}
 */
function pattern(glob) {
  const directory = glob.endsWith("/**");
  if (directory) glob = glob.slice(0, -3);
  let result = "^";
  for (let i = 0; i < glob.length; i++) {
    if (glob.slice(i, i + 3) === "**/") {
      result += "(?:.*/)?";
      i += 2;
    } else if (glob.slice(i, i + 2) === "**") {
      result += ".*";
      i++;
    } else if (glob[i] === "*") result += "[^/]*";
    else if (glob[i] === "?") result += "[^/]";
    else result += (glob[i] ?? "").replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  }
  // oxlint-disable-next-line eslint/require-unicode-regexp -- adding u would widen the i flag to Unicode case folds (for example a long s matching s) and change which paths are denied
  return new RegExp(`${result}${directory ? "(?:/.*)?" : ""}$`, "i");
}

/**
 * @param {string} path
 * @returns {string}
 */
function physical(path) {
  let parent = path;
  while (!existsSync(parent)) {
    const next = dirname(parent);
    if (next === parent) return path;
    parent = next;
  }
  return resolve(realpathSync(parent), relative(parent, path));
}

/**
 * @param {unknown} payload
 * @returns {payload is Invocation}
 */
function isInvocation(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return false;
  const toolInput = Reflect.get(payload, "tool_input");
  return (
    Boolean(toolInput) &&
    typeof toolInput === "object" &&
    !Array.isArray(toolInput) &&
    typeof Reflect.get(payload, "tool_name") === "string"
  );
}

/**
 * @param {unknown} policy
 * @returns {policy is Policy}
 */
function isPolicy(policy) {
  if (!policy || typeof policy !== "object") return false;
  return ["protected_paths", "allowed_paths"].every((key) => {
    const list = Reflect.get(policy, key);
    return (
      Array.isArray(list) && list.every((value) => typeof value === "string")
    );
  });
}

/**
 * @param {ToolInput} input
 * @param {string} root
 * @param {string} effectKind
 * @param {{ subtreePatterns: RegExp[], filePatterns: RegExp[], allowedPatterns: RegExp[] }} patterns
 * @returns {(path: string) => boolean}
 */
function pathBlocker(input, root, effectKind, patterns) {
  const { subtreePatterns, filePatterns, allowedPatterns } = patterns;
  return (path) => {
    const absolute = resolve(input.workdir ?? root, path);
    // Only the endpoint may supply validated internal namespace effects. Raw native/CLI calls dereference.
    const effect =
      effectKind === "namespace"
        ? resolve(physical(dirname(absolute)), basename(absolute))
        : physical(absolute);
    const candidates = [path, relative(root, absolute), relative(root, effect)];
    return candidates.some(
      (candidate) =>
        subtreePatterns.some((glob) => glob.test(candidate)) ||
        (filePatterns.some((glob) => glob.test(candidate)) &&
          !allowedPatterns.some((glob) => glob.test(candidate))),
    );
  };
}

/**
 * @param {ToolInput} input
 * @param {(path: string) => boolean} blocked
 * @returns {ReturnType<typeof deny> | undefined}
 */
function shellDecision(input, blocked) {
  if (typeof input.command !== "string")
    return deny("Invalid shell invocation; tool refused.");
  const command = input.command;
  // Metadata reveals filenames only. Chaining, redirection or substitution ends this carve-out.
  if (
    /^\s*(?:rtk\s+)?(?:\/[-\w/.]+\/)?git\s+(?:check-ignore|ls-files|status)\b[^\n;&|<>`$()]*$/u.test(
      command,
    )
  )
    return;
  // Bounded literal reference guard, including quoted snippets and assignments. It is not a shell AST.
  const text = command.replaceAll(/["']/gu, "");
  const tokens = text.split(/[\s;|&()=<>`,]+/u).filter(Boolean);
  return tokens.some((token) => blocked(token))
    ? deny(
        "Repository secret policy refuses shell references to protected paths.",
      )
    : undefined;
}

/**
 * @param {unknown} payload
 * @param {unknown} policy
 * @param {string} root
 * @param {string} [effectKind]
 */
export function decide(payload, policy, root, effectKind = "dereference") {
  if (!["namespace", "dereference"].includes(effectKind))
    return deny("Invalid repository effect kind; tool refused.");
  if (!isInvocation(payload))
    return deny("Invalid repository policy invocation; tool refused.");
  if (!isPolicy(policy))
    return deny("Repository secret policy is invalid; tool refused.");
  const protectedPaths = policy.protected_paths;
  const protectedPatterns = protectedPaths.map((glob) => pattern(glob));
  const subtreePatterns = protectedPaths
    .filter((glob) => glob.endsWith("/**"))
    .map((glob) => pattern(glob));
  const filePatterns = protectedPaths
    .filter((glob) => !glob.endsWith("/**"))
    .map((glob) => pattern(glob));
  const allowedPatterns = policy.allowed_paths.map((glob) => pattern(glob));
  const input = payload.tool_input;
  const blocked = pathBlocker(input, root, effectKind, {
    subtreePatterns,
    filePatterns,
    allowedPatterns,
  });
  if (input.include_ignored_files === true && protectedPatterns.length > 0) {
    return deny(
      "Repository secret policy refuses searches that include ignored files.",
    );
  }
  for (const path of [
    payload.requested_path,
    payload.target_path,
    input.file_path,
    input.path,
    input.relative_path,
  ]) {
    if (typeof path === "string" && blocked(path))
      return deny("Repository secret policy refuses this protected path.");
  }
  return payload.tool_name === "Bash"
    ? shellDecision(input, blocked)
    : undefined;
}
const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  /** @type {ReturnType<typeof deny> | undefined} */
  let result;
  try {
    const root = realpathSync(resolve(dirname(entry), ".."));
    result = decide(
      JSON.parse(readFileSync(0, "utf8")),
      JSON.parse(
        readFileSync(resolve(root, ".agents/agent-policy.json"), "utf8"),
      ),
      root,
    );
  } catch {
    result = deny(
      "Repository secret policy could not be loaded; tool refused.",
    );
  }
  if (result) process.stdout.write(`${JSON.stringify(result)}\n`);
}
