// Checks the mechanical rules of the JavaScript Toolchain Convention over the tracked tree: the pins, the lockfile, the
// CI install commands, the Node.js and pnpm version sources, the Dockerfile Node image, the disable directives, the
// type-check configuration, and the oxlint categories and exception classes. The convention is
// repo-governance/conventions/structure/javascript-toolchain.md. The js-toolchain gate runs this at the pull-request
// surface. It reads tracked files only, so a local file that Git does not track can neither pass nor fail it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";

const root = path.resolve(import.meta.dirname, "..");
const PNPM_PIN = /^pnpm@\d+\.\d+\.\d+$/u;
const EXACT_VERSION = /^\d+\.\d+\.\d+$/u;
const NODE_PIN = /^node\s*=\s*"(?<version>\d+\.\d+\.\d+)"\s*$/mu;
const MISE_PNPM_PIN = /^pnpm\s*=\s*"(?<version>\d+\.\d+\.\d+)"\s*$/mu;
const MIN_RELEASE_AGE = /^minimumReleaseAge:\s*10080\s*$/mu;
const DIRECTIVE = /(?:oxlint|eslint)-disable/u;
const DIRECTIVE_FORM = /(?:oxlint|eslint)-disable-(?:next-)?line\s+[^\s,]+\s+--\s+\S/u;
// A class heading is a comment line that opens with one of the five classes, and nothing else.
const CLASS_HEADING = /^\s*\/\/\s*\((?<letter>[a-e])\)\s/u;
// Any comment line that opens with a parenthesised label, including one that names no class.
const LABEL_HEADING = /^\s*\/\/\s*\([^)]*\)/u;
const COMMENT = /^\s*\/\//u;
// Structure that a group may cross: an opening brace, a "files" line, or the start of a "rules" block.
const STRUCTURE = /^\s*(?:\{\s*|"files"\s*:.*|"rules"\s*:\s*\{\s*)$/u;
// An off rule: the value is "off" or "allow", 0, or an array that starts with one of them.
const OFF_RULE = /"(?<rule>[^"]+)"\s*:\s*(?:"(?:off|allow)"|0(?![\d.])|\[\s*(?:"(?:off|allow)"|0)\s*(?:,[^\]]*)?\])/gu;
const CATEGORIES = ["correctness", "suspicious", "pedantic", "perf", "style", "restriction", "nursery"];
const SOURCE = /\.(?:[cm]?[jt]sx?)$/u;
const SUPPRESSION_FILE = /(?:oxlint|eslint)[-.](?:suppressions?|baseline)/u;
const FORMATTER_FILE =
  /^(?:\.prettierrc[^/]*|\.prettierignore|\.eslintrc[^/]*|\.eslintignore|eslint\.config\.[cm]?[jt]s|biome\.jsonc?)$/u;
const FORMATTER_PACKAGE = /^(?:prettier|eslint|@biomejs\/biome)$/u;
const FROM_IMAGE = /^\s*FROM\s+(?:--platform=\S+\s+)?(?<image>\S+)(?:\s+AS\s+(?<stage>\S+))?/iu;
// Docker permits the default HTTPS port to be named explicitly on an official registry host.
const OFFICIAL_NODE_IMAGE =
  /^(?:(?:docker\.io|index\.docker\.io|registry-1\.docker\.io)(?::0*443)?\/)?(?:library\/)?node(?=[:@]|$)/iu;
// The image's Alpine and Debian variants retain the exact Node.js version, including the slim aliases.
const NODE_IMAGE_TAG =
  /^:(?<version>\d+\.\d+\.\d+)(?:-(?:alpine(?:\d+\.\d+)?|(?:bookworm|bullseye|trixie)(?:-slim)?|slim))?$/u;
const IMAGE_DIGEST = /^sha256:[a-f\d]{64}$/u;
const DOCKERFILE = /(?:^|\/)Dockerfile(?:\.[^/]*)?$/u;
const WORKFLOW = /^\.github\/workflows\/.+\.ya?ml$/u;
// A composite action may sit anywhere in the tree, since a job reaches one through `uses:` with any path.
const ACTION = /(?:^|\/)action\.ya?ml$/u;
// Only a composite action under .github/actions, or one that a local uses: names, is required to parse as an action.
const COMPOSITE_DIR = /^\.github\/actions\/(?:.+\/)?action\.ya?ml$/u;
// What a shell command string leaves behind when the checker cannot read it, so its caller fails closed.
const UNREADABLE_SHELL = "unreadable shell command string";
const SHELL_NAMES = new Set(["sh", "bash", "dash", "zsh", "ksh"]);
const MAX_COLUMNS = 120;
// A large tree's path list outgrows the default 1 MiB child-process buffer.
const TRACKED_LIST_BYTES = 134_217_728;
// The line above a reason comment: a second comment line there means the reason runs past one line.
const REASON_GAP = 2;

/** @type {string[]} */
const failures = [];

/**
 * @param {string} rule
 * @param {string} message
 */
function fail(rule, message) {
  failures.push(`rule ${rule}: ${message}`);
}

/**
 * @returns {string[]}
 */
function tracked() {
  const out = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: TRACKED_LIST_BYTES });
  return out.split("\0").filter((name) => name !== "");
}

/**
 * @param {string} name
 * @returns {string}
 */
function read(name) {
  return readFileSync(path.join(root, name), "utf8");
}

/**
 * @param {unknown} value
 * @returns {value is Readonly<Record<string, unknown>>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {Readonly<Record<string, unknown>>}
 */
function recordOf(value) {
  return isRecord(value) ? value : {};
}

/**
 * @param {string} text
 * @returns {Readonly<Record<string, unknown>>}
 */
function parseRecord(text) {
  /** @type {unknown} */
  const value = JSON.parse(text);
  return recordOf(value);
}

/**
 * @param {readonly string[]} files
 * @param {Readonly<Record<string, unknown>>} pkg
 */
function checkPackage(files, pkg) {
  if (typeof pkg.packageManager !== "string" || !PNPM_PIN.test(pkg.packageManager)) {
    fail("1", "package.json packageManager must name one exact pnpm version");
  }
  if (!files.includes("pnpm-lock.yaml")) {
    fail("2", "pnpm-lock.yaml is not tracked");
  }
  for (const other of ["package-lock.json", "yarn.lock", "npm-shrinkwrap.json"]) {
    if (files.includes(other)) {
      fail("2", `${other} is tracked`);
    }
  }
  const workspace = files.includes("pnpm-workspace.yaml") ? read("pnpm-workspace.yaml") : "";
  if (!MIN_RELEASE_AGE.test(workspace)) {
    fail("3", "pnpm-workspace.yaml must set minimumReleaseAge to 10080");
  }
  if ("volta" in pkg) {
    fail("6", "package.json has a volta field");
  }
  for (const name of [".nvmrc", ".node-version"]) {
    if (files.includes(name)) {
      fail("6", `${name} is tracked`);
    }
  }
  const { lint } = recordOf(pkg.scripts);
  if (typeof lint !== "string" || !lint.includes("--type-aware") || !lint.includes("--deny-warnings")) {
    fail("7", "the lint script must pass --type-aware and --deny-warnings");
  }
  const devDependencies = recordOf(pkg.devDependencies);
  for (const name of Object.keys(devDependencies)) {
    if (FORMATTER_PACKAGE.test(name)) {
      fail("9", `devDependencies names ${name}, a formatter or linter the convention retires`);
    }
  }
  const { typescript } = devDependencies;
  if (typeof typescript !== "string" || !EXACT_VERSION.test(typescript)) {
    fail("15", "devDependencies must pin typescript to one exact version for the type-check gate");
  }
}

/**
 * @param {readonly string[]} files
 * @param {Readonly<Record<string, unknown>>} pkg
 * @returns {string | null}
 */
function checkMise(files, pkg) {
  if (!files.includes(".mise.toml")) {
    fail("6", ".mise.toml is not tracked");
    return null;
  }
  const text = read(".mise.toml");
  const match = NODE_PIN.exec(text);
  if (!match?.groups?.version) {
    fail("6", ".mise.toml must pin node to one exact version");
    return null;
  }
  const pnpm = MISE_PNPM_PIN.exec(text)?.groups?.version;
  const packageManager = typeof pkg.packageManager === "string" ? pkg.packageManager : "";
  if (pnpm === undefined || `pnpm@${pnpm}` !== packageManager) {
    fail("6", ".mise.toml pins pnpm to a version other than packageManager in package.json");
  }
  for (const [index, line] of text.split("\n").entries()) {
    if (line.length > MAX_COLUMNS) {
      fail("6", `.mise.toml:${index + 1} runs past ${MAX_COLUMNS} columns`);
    }
  }
  return match.groups.version;
}

/**
 * @param {readonly string[]} files
 */
function checkTypeCheck(files) {
  if (!files.includes("tsconfig.json")) {
    fail("15", "tsconfig.json is not tracked");
    return;
  }
  const options = recordOf(parseRecord(read("tsconfig.json")).compilerOptions);
  for (const key of ["allowJs", "checkJs", "strict", "noUncheckedIndexedAccess"]) {
    if (options[key] !== true) {
      fail("15", `tsconfig.json must set compilerOptions.${key} to true`);
    }
  }
  const repoConfig = read("repo-config.yml");
  if (!repoConfig.includes("id: js-typecheck")) {
    fail("15", "repo-config.yml has no js-typecheck gate entry");
  }
}

/**
 * Resolve only unambiguous long-option prefixes, including non-executing modes.
 * @param {string} option
 * @param {readonly string[]} names
 * @returns {string}
 */
function expandLongOption(option, names) {
  if (!option.startsWith("--") || option === "--") {
    return option;
  }
  const longPrefixWidth = 2;
  const [name = "", ...values] = option.slice(longPrefixWidth).split("=");
  const matches = names.filter((candidate) => candidate.startsWith(name));
  let full = name;
  if (!names.includes(name)) {
    if (matches.length !== 1 || matches[0] === undefined) {
      return option;
    }
    [full] = matches;
  }
  return `--${full}${values.length > 0 ? `=${values.join("=")}` : ""}`;
}

/**
 * Env accepts flag-only options and options with a separate or attached value before its command.
 * Other modes, such as split-string, require parsing option data and are left outside this literal parser.
 * @param {readonly string[]} part
 * @returns {number}
 */
function envPrefixWidth(part) {
  let index = 1;
  const optionWidth = 2;
  while (part[index]?.startsWith("-")) {
    const option = expandLongOption(part[index] ?? "", [
      "ignore-environment",
      "env0-from",
      "default-signal",
      "ignore-signal",
      "block-signal",
      "list-signal-handling",
      "quoting-style",
      "null",
      "unset",
      "chdir",
      "split-string",
      "debug",
      "help",
      "version",
      "argv0",
      "file",
    ]);
    if (option === "--") {
      return index + 1;
    }
    if (/^(?:-[iv]*[uCaf]|--(?:unset|chdir|argv0|file|env0-from|quoting-style))$/u.test(option)) {
      index += optionWidth;
      continue;
    }
    if (
      !/^(?:-|-[iv]+|--ignore-environment|--debug|--list-signal-handling|--(?:default-signal|ignore-signal|block-signal)(?:=.+)?|-[iv]*[uCaf].+|--(?:unset|chdir|argv0|file|env0-from|quoting-style)=.+)$/u.test(
        option
      )
    ) {
      return 0;
    }
    index += 1;
  }
  return index;
}

/**
 * @param {string} command
 * @param {string} token
 * @returns {boolean}
 */
function isSudoAssignment(command, token) {
  return command === "sudo" && /^[A-Za-z_][A-Za-z0-9_]*=.*/u.test(token);
}

/**
 * @param {string} first
 * @param {readonly string[]} part
 * @returns {number}
 */
function wrapperPrefixWidth(first, part) {
  let index = 1;
  const optionWidth = 2;
  while (part[index]?.startsWith("-") || isSudoAssignment(first, part[index] ?? "")) {
    if (isSudoAssignment(first, part[index] ?? "")) {
      index += 1;
      continue;
    }
    const option =
      first === "sudo"
        ? expandLongOption(part[index] ?? "", [
            "askpass",
            "auth-type",
            "bell",
            "background",
            "close-from",
            "login-class",
            "chdir",
            "preserve-env",
            "edit",
            "group",
            "set-home",
            "help",
            "host",
            "login",
            "remove-timestamp",
            "reset-timestamp",
            "list",
            "no-update",
            "non-interactive",
            "preserve-groups",
            "prompt",
            "chroot",
            "role",
            "stdin",
            "shell",
            "type",
            "other-user",
            "command-timeout",
            "user",
            "version",
            "validate",
          ])
        : (part[index] ?? "");
    if (option === "--") {
      return index + 1;
    }
    if (first === "time" || first === "command") {
      if (first === "time" ? option !== "-p" : !/^-p+$/u.test(option)) {
        return 0;
      }
    } else if (
      /^(?:-[ABbEHnNPSkis]*[ugCDRTprtach]|--(?:user|group|close-from|chdir|chroot|command-timeout|prompt|role|type|auth-type|login-class|host))$/u.test(
        option
      )
    ) {
      index += optionWidth;
      continue;
    } else if (
      !/^(?:-[ABbEHnNPSkis]+|--(?:askpass|bell|background|preserve-env(?:=.+)?|set-home|non-interactive|preserve-groups|stdin|reset-timestamp|login|shell|no-update)|-[ABbEHnNPSkis]*[ugCDRTprtach].+|--(?:user|group|close-from|chdir|chroot|command-timeout|prompt|role|type|auth-type|login-class|host)=.+)$/u.test(
        option
      )
    ) {
      return 0;
    }
    index += 1;
  }
  return index;
}

/**
 * @param {string} token
 * @returns {string}
 */
function executableName(token) {
  const slash = token.lastIndexOf("/");
  const name = token.slice(slash + 1);
  return slash !== -1 && /^[A-Za-z0-9_.-]+$/u.test(name) ? name : token;
}

const SHELL_PREFIX = /^(?:if|then|elif|else|do|while|until|!|\{|\}|[A-Za-z_][A-Za-z0-9_]*=.*)$/u;
const HIPPO_VALUE_OPTION =
  /^--(?:class|cwd|disk-path|reserve-cpu|reserve-memory-mib|resource-tier|source|label|tag|concurrency-env|wait-for-admission|lease-port|lease-owner|lease-min|lease-max|config|profile|color|output)$/u;

/**
 * HIPPO run requires a literal separator before the executable. Its documented value options may use a separate
 * or attached argument; the CLI accepts them on either side of run. Help and unrecognized options stop resolution.
 * @param {readonly string[]} part
 * @returns {number}
 */
function hippoPrefixWidth(part) {
  let index = 1;
  let run = false;
  const optionWidth = 2;
  while (index < part.length) {
    const token = part[index] ?? "";
    if (token === "run" && !run) {
      run = true;
      index += 1;
      continue;
    }
    if (token === "--") {
      const child = part[index + 1];
      // HIPPO executes its child directly; a shell prefix is not an executable.
      return run && child !== undefined && !SHELL_PREFIX.test(child) ? index + 1 : 0;
    }
    if (/^(?:--help|-h)=(?:0|f|F|false|False|FALSE)$/u.test(token)) {
      index += 1;
      continue;
    }
    const [option = ""] = token.split("=");
    if (!HIPPO_VALUE_OPTION.test(option)) {
      return 0;
    }
    index += token.includes("=") ? 1 : optionWidth;
  }
  return 0;
}

/**
 * GNU timeout executes a command after a duration, except for help and version modes.
 * @param {readonly string[]} part
 * @returns {number}
 */
function timeoutPrefixWidth(part) {
  let index = 1;
  const optionWidth = 2;
  while (index < part.length) {
    const token = part[index] ?? "";
    if (token === "--") {
      index += 1;
      break;
    }
    if (/^(?:-s|-k|--signal|--kill-after)$/u.test(token)) {
      index += optionWidth;
    } else if (/^(?:-v|--verbose|--foreground|--preserve-status|-s.+|-k.+|--signal=.+|--kill-after=.+)$/u.test(token)) {
      index += 1;
    } else {
      break;
    }
  }
  const duration = part[index] ?? "";
  return /^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)[smhd]?$/u.test(duration) && part[index + 1] !== undefined ? index + 1 : 0;
}

// Global flags that take no value, as mise 2026.12.6 lists them in its help. Any other global option without `=` may take
// the next word as its value, so the subcommand cannot be read past it.
const MISE_GLOBAL_BOOLEAN_OPTIONS = new Set([
  "-q",
  "--quiet",
  "-v",
  "--verbose",
  "-y",
  "--yes",
  "--silent",
  "--raw",
  "--locked",
  "--no-config",
  "--no-env",
  "--no-hooks",
  "--debug",
  "--trace",
  "--timings",
  "--no-timings",
  "-h",
  "--help",
  "-V",
  "--version",
]);
// Options that take no value, so the token after one is a tool name. Any other option without `=` may take a value.
const MISE_BOOLEAN_OPTIONS = new Set([
  "--yes",
  "-y",
  "--verbose",
  "-f",
  "--force",
  "-g",
  "--global",
  "--pin",
  "--debug",
  "--trace",
  "--timings",
  "--no-timings",
  "--dry-run",
  "-n",
  "-b",
  "--bump",
  "-q",
  "--quiet",
  "--silent",
  "--raw",
  "--locked",
]);
// Global options that take their value as the next word, so the subcommand comes after that word. Mise's help lists
// -C, -E, and -j; --log-level and --output are hidden and take a value too.
const MISE_VALUE_OPTIONS = new Set(["-C", "--cd", "-E", "--env", "-j", "--jobs", "--log-level", "--output"]);
// A global option in that set spans two words: the option and its value.
const MISE_VALUE_OPTION_WIDTH = 2;
// An attached short value, such as -C<dir>, and a cluster of short boolean flags, such as -vv, take no separate word.
const MISE_ATTACHED_SHORT = /^-[CEj]./u;
const MISE_SHORT_FLAGS = /^-[qvyhV]+$/u;
// The mise commands that run a command after their `--` separator, installing the tools that command needs first.
const MISE_EXEC = new Set(["exec", "x"]);

// A literal tool name: lowercase, with an optional version. Variables, expressions, and quoting never match.
const MISE_LITERAL_TOOL = /^[a-z0-9][a-z0-9._:/-]*(?:@[a-z0-9][a-z0-9._+-]*)?$/u;
// The two names mise gives Node.js, with or without a backend prefix such as core:.
const NODE_TOOL_LEAVES = new Set(["node", "nodejs"]);

/**
 * @param {string} tool
 * @returns {boolean} Whether a literal tool name, with any version removed, is a Node.js name.
 */
function isNodeTool(tool) {
  const name = tool.split("@")[0] ?? "";
  return NODE_TOOL_LEAVES.has(name.split(/[:/]/u).at(-1) ?? "");
}

/**
 * Fails closed: the tool list installs Node.js unless it is non-empty, every entry is a literal tool name, and no entry
 * names Node.js. An option whose value is not read counts as Node.js, because its value may be a tool name.
 * @param {readonly string[]} tokens - The tokens after the mise subcommand, or the whitespace-split install_args.
 * @returns {boolean} Whether the tool list can provision Node.js.
 */
function toolListNamesNode(tokens) {
  const tools = [];
  for (const token of tokens) {
    if (token.startsWith("-")) {
      if (!token.includes("=") && !MISE_BOOLEAN_OPTIONS.has(token)) {
        return true;
      }
      continue;
    }
    tools.push(token);
  }
  return tools.length === 0 || tools.some((tool) => !MISE_LITERAL_TOOL.test(tool) || isNodeTool(tool));
}

/**
 * The index of the mise subcommand: the first word after the global options. A global option that is not known may take
 * the next word as its value, so the subcommand is then unknown and the result is -1.
 * @param {readonly string[]} part
 * @returns {number}
 */
function miseSubcommandIndex(part) {
  let index = 1;
  while (part[index]?.startsWith("-")) {
    const option = part[index] ?? "";
    if (MISE_VALUE_OPTIONS.has(option)) {
      index += MISE_VALUE_OPTION_WIDTH;
    } else if (
      option.includes("=") ||
      MISE_GLOBAL_BOOLEAN_OPTIONS.has(option) ||
      MISE_SHORT_FLAGS.test(option) ||
      MISE_ATTACHED_SHORT.test(option)
    ) {
      index += 1;
    } else {
      return -1;
    }
  }
  return index;
}

/**
 * `mise exec` and `mise x` run the command after their `--` separator, installing the tools it needs first. Without a
 * separator the command cannot be told apart from the tools, so nothing is removed and each word stays in view.
 * @param {readonly string[]} part
 * @returns {number}
 */
function miseExecPrefixWidth(part) {
  const index = miseSubcommandIndex(part);
  if (index === -1 || !MISE_EXEC.has(part[index] ?? "")) {
    return 0;
  }
  const separator = part.indexOf("--", index + 1);
  return separator === -1 ? 0 : separator + 1;
}

// Widths of token groups: an option with its value, and a redirection or heredoc with its operator and target.
const PAIR = 2;
const TRIPLE = 3;
// Bounds the recursion through substitutions and shell strings, so a self-nesting input fails closed.
const MAX_SHELL_DEPTH = 16;
// The wrappers that run one word after their own options, mapped to the options that take a value before that word.
const NICE_VALUE_OPTIONS = new Set(["-n", "--adjustment"]);
const IONICE_VALUE_OPTIONS = new Set([
  "-c",
  "-n",
  "-p",
  "-P",
  "-u",
  "--class",
  "--classdata",
  "--pid",
  "--pgid",
  "--uid",
]);
const XARGS_VALUE_OPTIONS = new Set([
  "-a",
  "-d",
  "-E",
  "-I",
  "-L",
  "-n",
  "-P",
  "-s",
  "--arg-file",
  "--delimiter",
  "--eof",
  "--max-args",
  "--max-procs",
  "--max-chars",
  "--max-lines",
]);
const EXEC_VALUE_OPTIONS = new Set(["-a"]);
const STDBUF_VALUE_OPTIONS = new Set(["-i", "-o", "-e"]);
const DOAS_VALUE_OPTIONS = new Set(["-u", "-C"]);
const FLOCK_VALUE_OPTIONS = new Set(["-w", "-E", "--timeout", "--conflict-exit-code"]);
const NPX_VALUE_OPTIONS = new Set(["-p", "--package"]);
const WATCH_VALUE_OPTIONS = new Set(["-n", "--interval"]);
const NPX_NAMES = new Set(["npx", "pnpx", "bunx"]);
const COREPACK_TOOLS = new Set(["npm", "pnpm", "pn", "yarn", "yarnpkg"]);
const OPERAND_LAUNCHERS = new Map([
  ["nice", NICE_VALUE_OPTIONS],
  ["nohup", new Set()],
  ["setsid", new Set()],
  ["ionice", IONICE_VALUE_OPTIONS],
  ["xargs", XARGS_VALUE_OPTIONS],
  ["exec", EXEC_VALUE_OPTIONS],
  ["stdbuf", STDBUF_VALUE_OPTIONS],
  ["doas", DOAS_VALUE_OPTIONS],
]);
// The pnpm subcommands that run their operands as a command, so a pnpm word after one is a command.
const PNPM_EXEC_SUBCOMMANDS = new Set(["exec", "x", "dlx"]);
// The pnpm command names that a frozen install starts with, and any spelling of them that a shell word may name.
const PNPM_COMMANDS = new Set(["pnpm", "pn"]);
const PNPM_LAUNCHER = /^(?:pnpm|pn)(?:@.*)?$/u;
// The npm words that install packages: ci, install, and the i alias.
const NPM_INSTALL_WORDS = new Set(["ci", "install", "i"]);

/**
 * A command word: its text with quotes removed, and whether an expansion supplies part of it.
 * @typedef {{text: string, dyn: string}} Word
 */
/**
 * @typedef {{segments: Word[][], operators: number, substitutions: string[], unreadable: boolean, end: number, bodies: {segment: number, body: string}[]}} Scan
 */
/** @typedef {(text: string, start: number, nested: boolean, suppressed?: boolean) => Scan} ScanFunction */
/** @typedef {{text: string, dyn: string, quoted: boolean}} OpenWord */
/** @typedef {{delimiter: string, quoted: boolean, strip: boolean, segment: number}} Heredoc */
/**
 * @typedef {{
 *   text: string,
 *   nested: boolean,
 *   index: number,
 *   closed: boolean,
 *   depth: number,
 *   operators: number,
 *   pending: "none" | "target" | "delimiter",
 *   stripTabs: boolean,
 *   word: OpenWord | null,
 *   segments: Word[][],
 *   substitutions: string[],
 *   heredocs: Heredoc[],
 *   bodies: {segment: number, body: string}[],
 *   groups: boolean[],
 *   suppressed: boolean
 * }} ScanState
 */
/**
 * @typedef {{end: number, raw: string, kind: string, body: string}} Expansion
 */

/**
 * The options and operands before the command of a launcher. A value option takes the next word. Returns the index of
 * the command, or 0 when no word follows.
 * @param {readonly string[]} part
 * @param {ReadonlySet<string>} valueOptions
 * @returns {number}
 */
function operandsWidth(part, valueOptions) {
  let index = 1;
  while ((part[index] ?? "").startsWith("-") && part[index] !== "--") {
    index += valueOptions.has(part[index] ?? "") ? PAIR : 1;
  }
  if (part[index] === "--") {
    index += 1;
  }
  return part[index] === undefined ? 0 : index;
}

/**
 * The flock launcher takes its lock file as an operand, then the command. A -c option before the lock file names a shell string, not
 * a command, so it yields no width.
 * @param {readonly string[]} part
 * @returns {number}
 */
function flockPrefixWidth(part) {
  let index = 1;
  while ((part[index] ?? "").startsWith("-") && part[index] !== "--") {
    const token = part[index] ?? "";
    if (token === "-c" || token === "--command") {
      return 0;
    }
    index += FLOCK_VALUE_OPTIONS.has(token) ? PAIR : 1;
  }
  if (part[index] === "--") {
    index += 1;
  }
  return part[index + 1] === undefined ? 0 : index + 1;
}

/**
 * The npx launcher runs the word after its options. A -c or --call option names a shell string, so it yields no width.
 * @param {readonly string[]} part
 * @returns {number}
 */
function npxPrefixWidth(part) {
  let index = 1;
  while ((part[index] ?? "").startsWith("-") && part[index] !== "--") {
    const token = part[index] ?? "";
    if (token === "-c" || token === "--call" || token.startsWith("--call=")) {
      return 0;
    }
    index += NPX_VALUE_OPTIONS.has(token) ? PAIR : 1;
  }
  if (part[index] === "--") {
    index += 1;
  }
  return part[index] === undefined ? 0 : index;
}

// Pinned pnpm v12.29.0 CLI arities: revalidate with flag_relocation, config_overrides/tokens,
// parse_boundary, and the install-family/global CLI arguments when the pnpm pin changes.
const PNPM_VALUE_OPTIONS = new Set([
  "--dir",
  "--prefix",
  "--filter",
  "--filter-prod",
  "--reporter",
  "--loglevel",
  "--env-file",
  "--store-dir",
  "--store",
  "--state-dir",
  "--npmrc-auth-file",
  "--userconfig",
  "--workspace-packages",
  "--registry",
  "--https-proxy",
  "--http-proxy",
  "--no-proxy",
  "--test-pattern",
  "--changed-files-ignore-pattern",
  "--workspace-concurrency",
  "--resume-from",
  "--lockfile-dir",
  "--cpu",
  "--os",
  "--libc",
  "--merge-git-branch-lockfiles-branch-pattern",
  "--network-concurrency",
  "--fetch-timeout",
  "--fetch-warn-timeout-ms",
  "--fetch-min-speed-ki-bps",
  "--user-agent",
  "--pnpr-server",
  "--node-linker",
  "--allow-build",
]);
// The short pnpm options that take a value. pnpmShortOption reads -C and -F as valued; attached forms take no separate word.
const PNPM_SHORT_VALUE_OPTIONS = new Set(["-C", "-F"]);

/**
 * The pnpm exec, x, and dlx subcommands run the word after their own options as a command. Any other pnpm subcommand runs none.
 * @param {readonly string[]} part
 * @returns {number}
 */
function pnpmExecWidth(part) {
  let index = 1;
  while ((part[index] ?? "").startsWith("-")) {
    const option = part[index] ?? "";
    index += PNPM_VALUE_OPTIONS.has(option) || PNPM_SHORT_VALUE_OPTIONS.has(option) ? PAIR : 1;
  }
  if (!PNPM_EXEC_SUBCOMMANDS.has(part[index] ?? "")) {
    return 0;
  }
  index += 1;
  while ((part[index] ?? "").startsWith("-")) {
    index += 1;
  }
  return part[index] === undefined ? 0 : index;
}

/**
 * The corepack launcher runs its tool operand when that tool is a package manager, with or without a version; otherwise
 * it runs none the checker reads.
 * @param {readonly string[]} part
 * @returns {number}
 */
function corepackWidth(part) {
  let index = 1;
  while ((part[index] ?? "").startsWith("-")) {
    index += 1;
  }
  return COREPACK_TOOLS.has(executableName(part[index] ?? "").split("@")[0] ?? "") ? index : 0;
}

/**
 * The number of leading words consumed by a recognized command wrapper or launcher. Zero means the word at the start of
 * the part is the command it runs, or that no command the checker reads follows.
 * @param {readonly string[]} part
 * @returns {number}
 */
function commandPrefixWidth(part) {
  const raw = part[0] ?? "";
  if (SHELL_PREFIX.test(raw)) {
    return 1;
  }
  const first = executableName(raw);
  if (first === "hippo") {
    return hippoPrefixWidth(part);
  }
  if (first === "env") {
    return envPrefixWidth(part);
  }
  if (first === "timeout") {
    return timeoutPrefixWidth(part);
  }
  if (first === "mise") {
    return miseExecPrefixWidth(part);
  }
  if (first === "sudo" || first === "time" || first === "command") {
    return wrapperPrefixWidth(first, part);
  }
  if (first === "flock") {
    return flockPrefixWidth(part);
  }
  if (NPX_NAMES.has(first)) {
    return npxPrefixWidth(part);
  }
  if (PNPM_LAUNCHER.test(first)) {
    return pnpmExecWidth(part);
  }
  if (first === "corepack") {
    return corepackWidth(part);
  }
  const valueOptions = OPERAND_LAUNCHERS.get(first);
  return valueOptions === undefined ? 0 : operandsWidth(part, valueOptions);
}

/**
 * The index of the backtick that closes a backtick substitution, or -1 when none does.
 * @param {string} text
 * @param {number} from
 * @returns {number}
 */
function findBacktick(text, from) {
  for (let index = from; index < text.length; index += 1) {
    if (text.charAt(index) === "\\") {
      index += 1;
    } else if (text.charAt(index) === "`") {
      return index;
    }
  }
  return -1;
}

/**
 * A backtick substitution, from its opening backtick to its closing one.
 * @param {string} text
 * @param {number} index
 * @returns {Expansion | null}
 */
function readBacktick(text, index) {
  const close = findBacktick(text, index + 1);
  if (close === -1) {
    return null;
  }
  return { body: text.slice(index + 1, close), end: close + 1, kind: "subst", raw: text.slice(index, close + 1) };
}

/**
 * A dollar-parenthesis substitution, read by the same scanner, so a quote or comment inside it is read correctly.
 * @param {string} text
 * @param {number} index
 * @param {ScanFunction} scan
 * @returns {Expansion | null}
 */
function readSubstitution(text, index, scan) {
  const inner = scan(text, index + PAIR, true, text.charAt(index + PAIR) === "(");
  if (inner.unreadable || text.charAt(inner.end) !== ")") {
    return null;
  }
  return {
    body: text.slice(index + PAIR, inner.end),
    end: inner.end + 1,
    kind: "subst",
    raw: text.slice(index, inner.end + 1),
  };
}

/**
 * A braced parameter, which may nest braces inside its own braces.
 * @param {string} text
 * @param {number} index
 * @returns {Expansion | null}
 */
function readBraced(text, index) {
  let open = 1;
  let end = index + PAIR;
  while (end < text.length && open > 0) {
    if (text.charAt(end) === "{") {
      open += 1;
    } else if (text.charAt(end) === "}") {
      open -= 1;
    }
    end += 1;
  }
  return open > 0 ? null : { body: "", end, kind: "var", raw: text.slice(index, end) };
}

/**
 * An ANSI-C quoted string, which a dollar sign and single quote begin.
 * @param {string} text
 * @param {number} index
 * @returns {Expansion | null}
 */
function readAnsiQuoted(text, index) {
  let end = index + PAIR;
  while (end < text.length && text.charAt(end) !== "'") {
    end += text.charAt(end) === "\\" ? PAIR : 1;
  }
  return end >= text.length ? null : { body: "", end: end + 1, kind: "var", raw: text.slice(index, end + 1) };
}

/**
 * A parameter name, such as HOME after a dollar sign.
 * @param {string} text
 * @param {number} index
 * @returns {Expansion}
 */
function readName(text, index) {
  let end = index + 1;
  while (end < text.length && /^[A-Za-z0-9_]$/u.test(text.charAt(end))) {
    end += 1;
  }
  return { body: "", end, kind: "var", raw: text.slice(index, end) };
}

/**
 * The expansion that starts at index: a substitution, a parameter, or a dollar sign that names nothing.
 * @param {string} text
 * @param {number} index
 * @param {ScanFunction} scan
 * @returns {Expansion | null} Null when the expansion never closes.
 */
function readExpansion(text, index, scan) {
  const next = text.charAt(index + 1);
  if (text.charAt(index) === "`") {
    return readBacktick(text, index);
  }
  if (next === "(") {
    return readSubstitution(text, index, scan);
  }
  if (next === "{") {
    return readBraced(text, index);
  }
  if (next === "'") {
    return readAnsiQuoted(text, index);
  }
  if (/^[A-Za-z_]$/u.test(next)) {
    return readName(text, index);
  }
  if (/^[0-9@*#?$!-]$/u.test(next)) {
    return { body: "", end: index + PAIR, kind: "var", raw: text.slice(index, index + PAIR) };
  }
  return { body: "", end: index + 1, kind: "literal", raw: "$" };
}

/**
 * The substitutions that an unquoted heredoc body runs. Its other text is data, so it is not read as commands.
 * @param {string} body
 * @param {ScanFunction} scan
 * @returns {string[]}
 */
function heredocSubstitutions(body, scan) {
  /** @type {string[]} */
  const found = [];
  for (let index = 0; index < body.length; index += 1) {
    const char = body.charAt(index);
    if (char === "\\") {
      index += 1;
    } else if (char === "$" || char === "`") {
      const expansion = readExpansion(body, index, scan);
      if (expansion === null) {
        found.push(body.slice(index));
        break;
      }
      if (expansion.kind === "subst") {
        found.push(expansion.body);
      }
      index = expansion.end - 1;
    }
  }
  return found;
}

/**
 * Makes the word under construction exist, and records whether it was quoted.
 * @param {ScanState} state
 * @param {boolean} quoted
 */
function openWord(state, quoted) {
  state.word ??= { dyn: "", quoted: false, text: "" };
  state.word.quoted ||= quoted;
}

/**
 * Adds text to the word under construction, marking it dynamic when an expansion supplies the text.
 * @param {ScanState} state
 * @param {string} chars
 * @param {string} dyn
 * @param {boolean} quoted
 */
function appendText(state, chars, dyn, quoted) {
  openWord(state, quoted);
  if (state.word === null) {
    return;
  }
  state.word.text += chars;
  if (dyn === "var") {
    state.word.dyn = "var";
  } else if (dyn === "subst" && state.word.dyn === "") {
    state.word.dyn = "subst";
  }
}

/**
 * Ends the word under construction. A redirection target and a heredoc delimiter are not command words.
 * @param {ScanState} state
 */
function finishWord(state) {
  const done = state.word;
  state.word = null;
  if (done === null) {
    return;
  }
  if (state.pending === "target") {
    state.pending = "none";
    return;
  }
  if (state.pending === "delimiter") {
    state.pending = "none";
    state.heredocs.push({
      delimiter: done.text,
      quoted: done.quoted,
      segment: state.segments.length - 1,
      strip: state.stripTabs,
    });
    return;
  }
  const current = state.segments.at(-1) ?? [];
  // A brace is a keyword only where a command begins.
  if (current.length === 0 && !done.quoted && (done.text === "{" || done.text === "}")) {
    return;
  }
  current.push({ dyn: done.dyn, text: done.text });
}

/**
 * Ends the current command and begins the next one.
 * @param {ScanState} state
 */
function startSegment(state) {
  finishWord(state);
  state.segments.push([]);
}

/**
 * Appends an expansion that is read outside a quoted string or inside a double-quoted one.
 * @param {ScanState} state
 * @param {ScanFunction} scan
 * @param {boolean} quoted
 * @returns {boolean} False when the expansion never closes.
 */
function readExpansionInto(state, scan, quoted) {
  const expansion = readExpansion(state.text, state.index, scan);
  if (expansion === null) {
    return false;
  }
  if (expansion.kind === "subst") {
    state.substitutions.push(expansion.body);
  }
  appendText(state, expansion.raw, expansion.kind, quoted);
  state.index = expansion.end;
  return true;
}

/**
 * @param {ScanState} state
 * @returns {boolean} Always true: a space ends the word.
 */
function readSpace(state) {
  finishWord(state);
  state.index += 1;
  return true;
}

/**
 * @param {ScanState} state
 * @returns {boolean} Always true: a plain character joins the word.
 */
function readPlain(state) {
  appendText(state, state.text.charAt(state.index), "", false);
  state.index += 1;
  return true;
}

/**
 * A hash begins a comment only at the start of a word, so a hash inside a word is a plain character.
 * @param {ScanState} state
 * @returns {boolean} Always true.
 */
function readHash(state) {
  if (state.word !== null) {
    return readPlain(state);
  }
  const end = state.text.indexOf("\n", state.index);
  state.index = end === -1 ? state.text.length : end;
  return true;
}

/**
 * Consumes the lines of one heredoc body, up to its delimiter line.
 * @param {ScanState} state
 * @param {Heredoc} heredoc
 * @returns {string} The body text, without its delimiter line.
 */
function readHeredocBody(state, heredoc) {
  /** @type {string[]} */
  const body = [];
  while (state.index < state.text.length) {
    const end = state.text.indexOf("\n", state.index);
    const lineEnd = end === -1 ? state.text.length : end;
    const line = state.text.slice(state.index, lineEnd);
    state.index = lineEnd + 1;
    if ((heredoc.strip ? line.replace(/^\t+/u, "") : line) === heredoc.delimiter) {
      break;
    }
    body.push(line);
  }
  return body.join("\n");
}

/**
 * A newline ends the command, and then each pending heredoc body is consumed. The body is kept with its command segment, so
 * a shell that reads its commands from standard input can have its body read as commands.
 * @param {ScanState} state
 * @param {ScanFunction} scan
 * @returns {boolean} Always true.
 */
function readNewline(state, scan) {
  startSegment(state);
  state.index += 1;
  for (const heredoc of state.heredocs.splice(0)) {
    const body = readHeredocBody(state, heredoc);
    state.bodies.push({ body, segment: heredoc.segment });
    if (!heredoc.quoted) {
      state.substitutions.push(...heredocSubstitutions(body, scan));
    }
  }
  return true;
}

/**
 * @param {ScanState} state
 * @returns {boolean} Always true: a backslash escapes the next character, and a continued line joins the word.
 */
function readBackslash(state) {
  const next = state.text.charAt(state.index + 1);
  if (next !== "" && next !== "\n") {
    appendText(state, next, "", true);
  }
  state.index += PAIR;
  return true;
}

/**
 * @param {ScanState} state
 * @returns {boolean} False when the quote never closes.
 */
function readSingleQuote(state) {
  const close = state.text.indexOf("'", state.index + 1);
  if (close === -1) {
    return false;
  }
  appendText(state, state.text.slice(state.index + 1, close), "", true);
  state.index = close + 1;
  return true;
}

/**
 * One character inside double quotes: an escape, an expansion, or a plain character.
 * @param {ScanState} state
 * @param {ScanFunction} scan
 * @returns {boolean} False when an expansion never closes.
 */
function readDoubleQuotedPart(state, scan) {
  const char = state.text.charAt(state.index);
  const next = state.text.charAt(state.index + 1);
  if (char === "\\" && next !== "" && '"\\$`\n'.includes(next)) {
    if (next !== "\n") {
      appendText(state, next, "", true);
    }
    state.index += PAIR;
    return true;
  }
  if (char === "$" || char === "`") {
    return readExpansionInto(state, scan, true);
  }
  appendText(state, char, "", true);
  state.index += 1;
  return true;
}

/**
 * @param {ScanState} state
 * @param {ScanFunction} scan
 * @returns {boolean} False when the quote never closes, or an expansion inside it never closes.
 */
function readDoubleQuote(state, scan) {
  openWord(state, true);
  state.index += 1;
  while (state.index < state.text.length) {
    if (state.text.charAt(state.index) === '"') {
      state.index += 1;
      return true;
    }
    if (!readDoubleQuotedPart(state, scan)) {
      return false;
    }
  }
  return false;
}

/**
 * @param {ScanState} state
 * @param {ScanFunction} scan
 * @returns {boolean} False when the expansion never closes.
 */
function readDollar(state, scan) {
  return readExpansionInto(state, scan, false);
}

/**
 * @param {ScanState} state
 * @returns {boolean} Always true: a semicolon separates commands.
 */
function readSemicolon(state) {
  startSegment(state);
  state.index += state.text.charAt(state.index + 1) === ";" ? PAIR : 1;
  return true;
}

/**
 * An ampersand is a separator, or the start of a redirection when it is followed by a greater-than sign.
 * @param {ScanState} state
 * @returns {boolean} Always true.
 */
function readAmpersand(state) {
  finishWord(state);
  if (state.text.charAt(state.index + 1) === ">") {
    state.operators += 1;
    state.pending = "target";
    state.index += state.text.charAt(state.index + PAIR) === ">" ? TRIPLE : PAIR;
    return true;
  }
  state.operators += 1;
  startSegment(state);
  state.index += state.text.charAt(state.index + 1) === "&" ? PAIR : 1;
  return true;
}

/**
 * A pipe, in any of its forms, separates commands.
 * @param {ScanState} state
 * @returns {boolean} Always true.
 */
function readPipe(state) {
  state.operators += 1;
  startSegment(state);
  const next = state.text.charAt(state.index + 1);
  state.index += next === "|" || next === "&" ? PAIR : 1;
  return true;
}

// Characters an arithmetic command may hold outside a quoted part or a substitution. A backslash or a hash is not arithmetic.
const ARITHMETIC_CHAR = /^[\w \t\n+*/%<>=!&|^~?:,.;()[\]{}-]$/u;
// Two words side by side are a command, not arithmetic. A substitution counts as one number, so its text is not read here.
const COMMAND_WORDS = /[\w)\]}"'`][ \t\n]+[\w$({"'`]/u;

/**
 * A quoted part of an arithmetic body: a single-quoted string, or a double-quoted one whose substitutions run. Returns
 * the index just past the closing quote and the substitutions read, or null when the quote never closes.
 * @param {string} text
 * @param {number} index
 * @param {ScanFunction} scan
 * @returns {{end: number, substitutions: string[]} | null}
 */
function arithmeticQuoted(text, index, scan) {
  if (text.charAt(index) === "'") {
    const close = text.indexOf("'", index + 1);
    return close === -1 ? null : { end: close + 1, substitutions: [] };
  }
  /** @type {string[]} */
  const substitutions = [];
  let end = index + 1;
  while (end < text.length && text.charAt(end) !== '"') {
    const char = text.charAt(end);
    if (char === "\\") {
      end += PAIR;
    } else if (char === "$" || char === "`") {
      const expansion = readExpansion(text, end, scan);
      if (expansion === null) {
        return null;
      }
      if (expansion.kind === "subst") {
        substitutions.push(expansion.body);
      }
      ({ end } = expansion);
    } else {
      end += 1;
    }
  }
  return end < text.length ? { end: end + 1, substitutions } : null;
}

/**
 * The end of an arithmetic command whose body starts at from: the index just past the closing double parenthesis, and
 * the substitutions the body runs. Quoted parts count as one value, and their substitutions run. Null when the body is
 * not arithmetic or never closes, and the caller reads it as shell. Bash reads a double parenthesis as a subshell when
 * its body is not arithmetic, so only a body that is arithmetic is skipped, and a shift in it never opens a heredoc.
 * @param {string} text
 * @param {number} from
 * @param {ScanFunction} scan
 * @returns {{end: number, substitutions: string[]} | null}
 */
function arithmeticEnd(text, from, scan) {
  /** @type {string[]} */
  const substitutions = [];
  let outer = "";
  let depth = 0;
  let index = from;
  while (index < text.length) {
    const char = text.charAt(index);
    if (char === "$" || char === "`") {
      const expansion = readExpansion(text, index, scan);
      if (expansion === null) {
        return null;
      }
      if (expansion.kind === "subst") {
        substitutions.push(expansion.body);
        outer += " 0 ";
      } else {
        outer += expansion.raw;
      }
      index = expansion.end;
    } else if (char === "'" || char === '"') {
      const quoted = arithmeticQuoted(text, index, scan);
      if (quoted === null) {
        return null;
      }
      substitutions.push(...quoted.substitutions);
      outer += " 0 ";
      index = quoted.end;
    } else {
      if (char === ")" && depth === 0) {
        return text.charAt(index + 1) === ")" && !COMMAND_WORDS.test(outer)
          ? { end: index + PAIR, substitutions }
          : null;
      }
      if (!ARITHMETIC_CHAR.test(char)) {
        return null;
      }
      if (char === "(") {
        depth += 1;
      } else if (char === ")") {
        depth -= 1;
      }
      outer += char;
      index += 1;
    }
  }
  return null;
}

/**
 * An opening parenthesis. A double parenthesis that starts a command and closes as arithmetic is skipped, with the
 * substitutions it runs read; any other parenthesis opens a group.
 * @param {ScanState} state
 * @param {ScanFunction} scan
 * @returns {boolean} Always true: a group opens a command.
 */
function readOpenParen(state, scan) {
  if (state.word === null && state.text.charAt(state.index + 1) === "(") {
    const arithmetic = arithmeticEnd(state.text, state.index + PAIR, scan);
    if (arithmetic !== null) {
      startSegment(state);
      state.substitutions.push(...arithmetic.substitutions);
      state.index = arithmetic.end;
      return true;
    }
  }
  state.groups.push(state.text.charAt(state.index + 1) === "(");
  startSegment(state);
  state.depth += 1;
  state.index += 1;
  return true;
}

/**
 * A closing parenthesis ends a substitution, when the text is one, and otherwise ends a group.
 * @param {ScanState} state
 * @returns {boolean} Always true.
 */
function readCloseParen(state) {
  if (state.depth === 0 && state.nested) {
    finishWord(state);
    state.closed = true;
    return true;
  }
  state.groups.pop();
  state.depth = Math.max(0, state.depth - 1);
  startSegment(state);
  state.index += 1;
  return true;
}

/**
 * A redirection. Its operator and target are dropped, and a descriptor number before it is part of it.
 * @param {ScanState} state
 * @returns {boolean} Always true.
 */
function readRedirect(state) {
  const fd = state.word !== null && !state.word.quoted && state.word.dyn === "" && /^[0-9]+$/u.test(state.word.text);
  if (fd) {
    state.word = null;
  } else {
    finishWord(state);
  }
  state.operators += 1;
  const char = state.text.charAt(state.index);
  const following = state.text.charAt(state.index + 1);
  if (char === "<" && following === "<" && state.text.charAt(state.index + PAIR) === "<") {
    state.pending = "target";
    state.index += TRIPLE;
  } else if (char === "<" && following === "<" && (state.suppressed || state.groups.includes(true))) {
    state.pending = "target";
    state.index += PAIR;
  } else if (char === "<" && following === "<") {
    state.stripTabs = state.text.charAt(state.index + PAIR) === "-";
    state.pending = "delimiter";
    state.index += state.stripTabs ? TRIPLE : PAIR;
  } else {
    state.pending = "target";
    state.index += following !== "" && "&>|<".includes(following) ? PAIR : 1;
  }
  return true;
}

/** @type {Map<string, (state: ScanState, scan: ScanFunction) => boolean>} */
const SCAN_HANDLERS = new Map([
  [" ", readSpace],
  ["\t", readSpace],
  ["\n", readNewline],
  ["#", readHash],
  ["\\", readBackslash],
  ["'", readSingleQuote],
  ['"', readDoubleQuote],
  ["$", readDollar],
  ["`", readDollar],
  [";", readSemicolon],
  ["&", readAmpersand],
  ["|", readPipe],
  ["(", readOpenParen],
  [")", readCloseParen],
  ["<", readRedirect],
  [">", readRedirect],
]);

/**
 * Reads shell text to its end, or to the parenthesis that closes a substitution. It removes quotes and comments, drops
 * the words of redirections, and splits the text at separators. A heredoc body is data when its delimiter is quoted, and
 * only its substitutions run otherwise. Substitution bodies are returned for the caller to read. It expands nothing, and
 * any form it cannot read makes the scan unreadable.
 * @param {string} text
 * @param {number} start
 * @param {boolean} nested - Whether the text is a substitution body, which ends at its unmatched closing parenthesis.
 * @param {boolean} [suppressed] - Whether the text lies inside a double parenthesis, where a shift is never a heredoc.
 * @returns {Scan}
 */
function scanShell(text, start, nested, suppressed = false) {
  /** @type {ScanState} */
  const state = {
    bodies: [],
    closed: false,
    depth: 0,
    groups: [],
    heredocs: [],
    index: start,
    nested,
    operators: 0,
    pending: "none",
    segments: [[]],
    stripTabs: false,
    substitutions: [],
    suppressed,
    text,
    word: null,
  };
  /** @type {ScanFunction} */
  const scanNested = (inner, position, isNested, extra = false) =>
    scanShell(inner, position, isNested, extra || state.suppressed || state.groups.includes(true));
  const unreadable = { bodies: [], end: text.length, operators: 0, segments: [], substitutions: [], unreadable: true };
  while (state.index < text.length && !state.closed) {
    const handler = SCAN_HANDLERS.get(text.charAt(state.index)) ?? readPlain;
    if (!handler(state, scanNested)) {
      return { ...unreadable, operators: state.operators };
    }
  }
  if (nested && !state.closed) {
    return { ...unreadable, operators: state.operators };
  }
  finishWord(state);
  return {
    bodies: state.bodies,
    end: state.closed ? state.index : text.length,
    operators: state.operators,
    segments: state.segments,
    substitutions: state.substitutions,
    unreadable: false,
  };
}

/**
 * @typedef {(part: readonly string[]) => string | null | undefined} PayloadReader
 */
// Shell options that take the next word as their value, so that word is not the script or the command string.
const SHELL_VALUE_FLAGS = new Set(["-O", "+O", "--rcfile", "--init-file"]);

/**
 * The command string that a shell runs with -c. Null means the shell reads its commands from standard input: with -s it
 * does so whatever its operands, and its heredoc body is then read as commands; with no body, as from a pipe, it is
 * refused. A script file is not read, so a shell that runs one yields no string. A version or help request, or a
 * syntax-only check (-n), runs no command, so it yields no string either.
 * @param {readonly string[]} part
 * @returns {string | null | undefined}
 */
function shellPayload(part) {
  let index = 1;
  let noexec = false;
  let stdin = false;
  while (index < part.length) {
    const token = part[index] ?? "";
    if (token === "--") {
      index += 1;
      break;
    }
    if (token === "--version" || token === "--help") {
      return;
    }
    if (SHELL_VALUE_FLAGS.has(token)) {
      index += PAIR;
    } else if (/^-[A-Za-z]*c[A-Za-z]*$/u.test(token)) {
      return part[index + 1];
    } else if (/^[-+][A-Za-z]+$/u.test(token)) {
      noexec ||= token.startsWith("-") && token.includes("n");
      stdin ||= token.startsWith("-") && token.includes("s");
      index += token.endsWith("o") ? PAIR : 1;
    } else if (token.startsWith("--")) {
      index += 1;
    } else if (token === "-" || token === "/dev/stdin") {
      stdin = true;
      break;
    } else {
      break;
    }
  }
  if (noexec) {
    return;
  }
  return stdin || index >= part.length ? null : undefined;
}

/**
 * The eval command joins its operands and runs them as shell text.
 * @param {readonly string[]} part
 * @returns {string}
 */
function evalPayload(part) {
  return part.slice(1).join(" ");
}

/**
 * The npx launcher runs a shell string through its -c or --call option, which precedes the package operand.
 * @param {readonly string[]} part
 * @returns {string | undefined}
 */
function npxPayload(part) {
  let index = 1;
  while ((part[index] ?? "").startsWith("-") && part[index] !== "--") {
    const token = part[index] ?? "";
    if (token === "-c" || token === "--call") {
      return part[index + 1];
    }
    if (token.startsWith("--call=")) {
      return token.slice("--call=".length);
    }
    index += NPX_VALUE_OPTIONS.has(token) ? PAIR : 1;
  }
}

/**
 * The mise exec and x commands run a shell string through their -c or --command option, which may follow the tool list.
 * @param {readonly string[]} part
 * @returns {string | undefined}
 */
function miseExecPayload(part) {
  const index = miseSubcommandIndex(part);
  if (index === -1 || !MISE_EXEC.has(part[index] ?? "")) {
    return;
  }
  for (let at = index + 1; at < part.length && part[at] !== "--"; at += 1) {
    const token = part[at] ?? "";
    if (token === "-c" || token === "--command") {
      return part[at + 1];
    }
    if (token.startsWith("--command=")) {
      return token.slice("--command=".length);
    }
  }
}

/**
 * The flock launcher runs a shell string through a -c option that precedes its lock file.
 * @param {readonly string[]} part
 * @returns {string | undefined}
 */
function flockPayload(part) {
  let index = 1;
  while ((part[index] ?? "").startsWith("-") && part[index] !== "--") {
    const token = part[index] ?? "";
    if (token === "-c" || token === "--command") {
      return part[index + 1];
    }
    index += FLOCK_VALUE_OPTIONS.has(token) ? PAIR : 1;
  }
}

/**
 * The watch command runs its operands, joined, as a shell string.
 * @param {readonly string[]} part
 * @returns {string | undefined}
 */
function watchPayload(part) {
  let index = 1;
  while ((part[index] ?? "").startsWith("-") && part[index] !== "--") {
    index += WATCH_VALUE_OPTIONS.has(part[index] ?? "") ? PAIR : 1;
  }
  if (part[index] === "--") {
    index += 1;
  }
  return part[index] === undefined ? undefined : part.slice(index).join(" ");
}

/**
 * The env command runs a shell string through its -S or --split-string option.
 * @param {readonly string[]} part
 * @returns {string | undefined}
 */
function envPayload(part) {
  for (let index = 1; index < part.length; index += 1) {
    const token = part[index] ?? "";
    if (token === "-S" || token === "--split-string") {
      return part[index + 1];
    }
    if (token.startsWith("--split-string=")) {
      return token.slice("--split-string=".length);
    }
    if (/^-S./u.test(token)) {
      return token.slice(PAIR);
    }
    if (!token.startsWith("-")) {
      break;
    }
  }
}

/** @type {Map<string, PayloadReader>} */
const PAYLOAD_READERS = new Map();
for (const name of SHELL_NAMES) {
  PAYLOAD_READERS.set(name, shellPayload);
}
for (const name of NPX_NAMES) {
  PAYLOAD_READERS.set(name, npxPayload);
}
PAYLOAD_READERS.set("eval", evalPayload);
PAYLOAD_READERS.set("mise", miseExecPayload);
PAYLOAD_READERS.set("flock", flockPayload);
PAYLOAD_READERS.set("watch", watchPayload);
PAYLOAD_READERS.set("env", envPayload);

/**
 * The command string a launcher or evaluator runs, or null when the checker cannot read it, or undefined when none.
 * @param {readonly string[]} part
 * @returns {string | null | undefined}
 */
function commandPayload(part) {
  return PAYLOAD_READERS.get(executableName(part[0] ?? ""))?.(part);
}

/**
 * The commands one simple command runs: the command itself, then each command that a launcher or shell string inside
 * it runs. In literal mode a command word that a variable supplies is unreadable. A shell that reads standard input runs
 * the heredoc bodies of its segment, which are read as commands; with none, it is unreadable.
 * @param {Word[]} words
 * @param {boolean} literal
 * @param {number} depth
 * @param {(text: string, literal: boolean, depth: number) => string[][]} recurse
 * @param {string[]} [bodies]
 * @returns {string[][]}
 */
function commandLevels(words, literal, depth, recurse, bodies = []) {
  /** @type {string[][]} */
  const parts = [];
  let rest = words;
  while (rest.length > 0) {
    if (literal && rest[0]?.dyn === "var") {
      parts.push([UNREADABLE_SHELL]);
      return parts;
    }
    const values = rest.map((word) => word.text);
    // An assignment or a keyword is not a command, so it is never emitted as one.
    if (!SHELL_PREFIX.test(values[0] ?? "")) {
      parts.push([executableName(values[0] ?? ""), ...values.slice(1)]);
    }
    const width = commandPrefixWidth(values);
    if (width === 0) {
      const payload = commandPayload(values);
      if (payload === null) {
        if (bodies.length === 0) {
          parts.push([UNREADABLE_SHELL]);
        }
        for (const body of bodies) {
          parts.push(...recurse(body, true, depth + 1));
        }
      } else if (payload !== undefined) {
        parts.push(...recurse(payload, true, depth + 1));
      }
      return parts;
    }
    rest = rest.slice(width);
  }
  return parts;
}

/**
 * Every command a shell text runs, each as its words with quotes removed, including the commands behind launchers and
 * shell strings. A command the checker cannot read is the UNREADABLE_SHELL marker. The output of a substitution is not
 * read. In literal mode, a command word that a variable supplies is unreadable.
 * @param {string} text
 * @param {boolean} [literal]
 * @param {number} [depth]
 * @returns {string[][]}
 */
function shellCommands(text, literal = false, depth = 0) {
  if (depth > MAX_SHELL_DEPTH) {
    return [[UNREADABLE_SHELL]];
  }
  const scan = scanShell(text, 0, false);
  if (scan.unreadable) {
    return [[UNREADABLE_SHELL]];
  }
  /** @type {string[][]} */
  const parts = [];
  for (const body of scan.substitutions) {
    parts.push(...shellCommands(body, literal, depth + 1));
  }
  for (const [index, segment] of scan.segments.entries()) {
    if (segment.length > 0) {
      const bodies = scan.bodies.filter((entry) => entry.segment === index).map((entry) => entry.body);
      parts.push(...commandLevels(segment, literal, depth, shellCommands, bodies));
    }
  }
  return parts;
}

const PNPM_BOOLEAN_OPTIONS = new Set([
  "--prod",
  "--dev",
  "--optional",
  "--ignore-scripts",
  "--ignore-pnpmfile",
  "--offline",
  "--prefer-offline",
  "--frozen-lockfile",
  "--lockfile-only",
  "--fix-lockfile",
  "--prefer-frozen-lockfile",
  "--ignore-manifest-check",
  "--auto-dedupe",
  "--merge-git-branch-lockfiles",
  "--trust-lockfile",
  "--update-checksums",
  "--dry-run",
  "--force",
  "--verify-deps-before-run-install",
  "--frozen-store",
  "--yes",
  "--ignore-workspace",
  "--progress",
  "--stream",
  "--aggregate-output",
  "--use-stderr",
  "--recursive",
  "--workspace-root",
  "--fail-if-no-match",
  "--include-workspace-root",
  "--sort",
  "--reverse",
  "--parallel",
  "--report-summary",
  "--bail",
]);
const PNPM_CONFIG_BOOLEAN_SETTINGS = new Set([
  "--allow-unused-patches",
  "--auto-dedupe",
  "--dangerously-allow-all-builds",
  "--engine-strict",
  "--force-legacy-deploy",
  "--frozen-lockfile",
  "--frozen-store",
  "--hoist",
  "--ignore-pnpmfile",
  "--ignore-scripts",
  "--link-workspace-packages",
  "--lockfile",
  "--lockfile-include-tarball-url",
  "--lockfile-only",
  "--merge-git-branch-lockfiles",
  "--node-experimental-package-map",
  "--offline",
  "--optimistic-repeat-install",
  "--prefer-frozen-lockfile",
  "--prefer-offline",
  "--prefer-workspace-packages",
  "--save-workspace-protocol",
  "--shamefully-hoist",
  "--shared-workspace-lockfile",
  "--side-effects-cache",
  "--side-effects-cache-readonly",
  "--strict-peer-dependencies",
  "--strict-ssl",
  "--trust-lockfile",
  "--unsafe-perm",
  "--verify-store-integrity",
  "--virtual-store-only",
]);
const PNPM_CONFIG_TEXT_SETTINGS = new Set([
  "--cache-dir",
  "--global-dir",
  "--hoist-pattern",
  "--lockfile-dir",
  "--local-address",
  "--merge-git-branch-lockfiles-branch-pattern",
  "--minimum-release-age-exclude",
  "--modules-dir",
  "--public-hoist-pattern",
  "--trust-policy-exclude",
  "--virtual-store-dir",
]);
const PNPM_CONFIG_ENUM_SETTINGS = new Map([
  ["--node-linker", new Set(["isolated", "hoisted", "pnp", "loaded"])],
  ["--package-import-method", new Set(["auto", "hardlink", "copy", "clone", "clone-or-copy"])],
  ["--pm-on-fail", new Set(["download", "error", "warn", "ignore"])],
  ["--runtime-on-fail", new Set(["download", "error", "warn", "ignore"])],
  ["--trust-policy", new Set(["off", "no-downgrade"])],
]);
const PNPM_CONFIG_UNSIGNED_SETTINGS = new Set(["--minimum-release-age", "--trust-policy-ignore-after"]);
const PNPM_MULTIPLE_VALUES = new Set(["--cpu", "--os", "--libc"]);
const PNPM_SPLIT_VALUE_WIDTH = 2;
const PNPM_I32_MIN = -2_147_483_648n;
const PNPM_I32_MAX = 2_147_483_647n;
const PNPM_U64_MAX = 18_446_744_073_709_551_615n;

/** @param {string} value
 * @returns {boolean | undefined}
 */
function pnpmBoolean(value) {
  if (["1", "true"].includes(value.toLowerCase())) {
    return true;
  }
  if (["0", "false"].includes(value.toLowerCase())) {
    return false;
  }
}

/** @param {string} name
 * @returns {boolean}
 */
function pnpmDeclaredBoolean(name) {
  const positive = name.startsWith("--no-") ? `--${name.slice("--no-".length)}` : name;
  return PNPM_BOOLEAN_OPTIONS.has(positive) || ["--production", "--no-color", "--no-runtime"].includes(name);
}

/** @param {string} name
 * @param {string} value
 * @returns {boolean | undefined}
 */
function pnpmSettingValue(name, value) {
  if (PNPM_CONFIG_BOOLEAN_SETTINGS.has(name)) {
    return (
      pnpmBoolean(value) !== undefined ||
      (name === "--link-workspace-packages" && value === "deep") ||
      (name === "--save-workspace-protocol" && value === "rolling")
    );
  }
  if (PNPM_CONFIG_TEXT_SETTINGS.has(name)) {
    return true;
  }
  if (name === "--child-concurrency") {
    return /^[+-]?\d+$/u.test(value) && BigInt(value) >= PNPM_I32_MIN && BigInt(value) <= PNPM_I32_MAX;
  }
  if (PNPM_CONFIG_UNSIGNED_SETTINGS.has(name)) {
    return /^\+?\d+$/u.test(value) && BigInt(value) <= PNPM_U64_MAX;
  }
  return PNPM_CONFIG_ENUM_SETTINGS.get(name)?.has(value);
}

/** @param {string} name
 * @param {string | undefined} next
 * @returns {number | undefined}
 */
function pnpmBareSettingWidth(name, next) {
  if (name.startsWith("--no-")) {
    return PNPM_CONFIG_BOOLEAN_SETTINGS.has(`--${name.slice("--no-".length)}`) ? 1 : undefined;
  }
  if (PNPM_CONFIG_BOOLEAN_SETTINGS.has(name)) {
    return next !== undefined && pnpmBoolean(next) !== undefined ? PNPM_SPLIT_VALUE_WIDTH : 1;
  }
  if (next === undefined || (PNPM_CONFIG_TEXT_SETTINGS.has(name) && next.startsWith("-"))) {
    return;
  }
  return pnpmSettingValue(name, next) === true ? PNPM_SPLIT_VALUE_WIDTH : undefined;
}

/** @param {string} option
 * @param {string | undefined} next
 * @returns {number | undefined}
 */
function pnpmLongOptionWidth(option, next) {
  const [name = "", ...values] = option.split("=");
  const inline = values.length > 0;
  const value = values.join("=");
  if (name.startsWith("--config.")) {
    const key = name
      .slice("--config.".length)
      .replaceAll(/(?<letter>[A-Z])/gu, "-$<letter>")
      .toLowerCase();
    return inline && key !== "" && pnpmSettingValue(`--${key}`, value) !== false ? 1 : undefined;
  }
  if (PNPM_VALUE_OPTIONS.has(name)) {
    return inline ? 1 : PNPM_SPLIT_VALUE_WIDTH;
  }
  if (pnpmDeclaredBoolean(name) || name === "--color") {
    return 1;
  }
  if (inline) {
    if (name === "--save-workspace-protocol" && value === "rolling") {
      return;
    }
    return pnpmSettingValue(name, value) === true ? 1 : undefined;
  }
  return pnpmBareSettingWidth(name, next);
}

/** @typedef {{width: number, known: boolean, informational: boolean}} PnpmOption */
/** @param {string} option
 * @param {boolean} prefix
 * @returns {PnpmOption}
 */
function pnpmShortOption(option, prefix) {
  if (option === "-s") {
    return { informational: false, known: true, width: 1 };
  }
  // A value-taking short ends the option cluster; the attached remainder is its operand, never another flag.
  const cluster = /^-(?<flags>[rwyPDhv]*)(?<valued>[CF])?(?<attached>.*)$/u.exec(option);
  const flags = cluster?.groups?.flags ?? "";
  const valued = cluster?.groups?.valued;
  const attached = cluster?.groups?.attached ?? "";
  const separated = valued !== undefined && attached === "";
  const known =
    (valued === undefined ? flags !== "" && attached === "" : prefix || separated) && (prefix || !flags.includes("v"));
  return {
    informational: known && (flags.includes("h") || (prefix && flags.includes("v"))),
    known,
    width: separated ? PNPM_SPLIT_VALUE_WIDTH : 1,
  };
}

/** @param {string} option
 * @param {string | undefined} next
 * @param {boolean} prefix
 * @returns {PnpmOption}
 */
function pnpmOption(option, next, prefix) {
  if (!option.startsWith("--")) {
    return pnpmShortOption(option, prefix);
  }
  if (option === "--help" || (prefix && option === "--version")) {
    return { informational: true, known: true, width: 1 };
  }
  if (option === "--silent") {
    return { informational: false, known: true, width: 1 };
  }
  const width = pnpmLongOptionWidth(option, next);
  return { informational: false, known: width !== undefined, width: width ?? 1 };
}

/** @typedef {{frozen: boolean, explicitFrozen: boolean, fix: boolean, informational: boolean}} PnpmInstallState */
/** @param {PnpmInstallState} state
 * @param {string} option
 * @param {boolean} informational
 * @returns {PnpmInstallState}
 */
function pnpmInstallState(state, option, informational) {
  const [name = "", value = "true"] = option.split("=");
  const boolean = pnpmBoolean(value);
  const next = { ...state, informational: state.informational || informational };
  // A config override names the same setting, so it changes the install exactly as the flag would.
  if (name.startsWith("--config.") && option.includes("=")) {
    const key = name
      .slice("--config.".length)
      .replaceAll(/(?<letter>[A-Z])/gu, "-$<letter>")
      .toLowerCase();
    return pnpmInstallState(state, `--${key}=${value}`, informational);
  }
  if (boolean === undefined) {
    return next;
  }
  switch (name) {
    case "--frozen-lockfile": {
      return { ...next, explicitFrozen: next.explicitFrozen || boolean, frozen: boolean };
    }
    case "--no-frozen-lockfile": {
      return { ...next, frozen: !boolean };
    }
    case "--fix-lockfile": {
      return { ...next, fix: boolean };
    }
    case "--no-fix-lockfile": {
      return { ...next, fix: !boolean };
    }
    default: {
      return next;
    }
  }
}

/** @typedef {{install: boolean, informational: boolean, frozen: boolean}} PnpmInstallStatus */
/**
 * Reads the pnpm command word that follows the global options. `install` is set for install, i, install-test, or it;
 * `frozen` is set only when that install names the frozen lockfile and no later flag undoes it.
 * @param {string[]} part
 * @returns {PnpmInstallStatus}
 */
function pnpmInstallStatus(part) {
  let index = 1;
  /** @param {PnpmInstallState} previous
   * @param {"prefix" | "install" | "install-test"} phase
   * @returns {PnpmInstallState}
   */
  const consumeOptions = (previous, phase) => {
    let state = previous;
    while (part[index]?.startsWith("-") && part[index] !== "--") {
      const option = part[index] ?? "";
      const parsed = pnpmOption(option, part[index + 1], phase === "prefix");
      if (phase === "install-test" && !parsed.known) {
        break;
      }
      state = pnpmInstallState(state, option, parsed.informational);
      index += parsed.width;
      if (phase === "install-test" && PNPM_MULTIPLE_VALUES.has(option)) {
        while (index < part.length && !part[index]?.startsWith("-")) {
          index += 1;
        }
      }
    }
    return state;
  };
  let state = consumeOptions({ explicitFrozen: false, fix: false, frozen: false, informational: false }, "prefix");
  // Each of these prefixes may appear once, with options between them, in any order.
  const prefixes = new Set();
  while (index < part.length) {
    const prefix = part[index] ?? "";
    const kind = ["recursive", "multi", "m"].includes(prefix) ? "recursive" : prefix;
    if (!["recursive", "pm", "with"].includes(kind) || prefixes.has(kind)) {
      break;
    }
    prefixes.add(kind);
    index += 1;
    state = consumeOptions(state, "prefix");
    if (kind === "with") {
      if (part[index] !== "current") {
        return { frozen: false, informational: false, install: false };
      }
      index += 1;
      state = consumeOptions(state, "prefix");
    }
  }
  const command = part[index] ?? "";
  const installTest = ["install-test", "it"].includes(command);
  if (!installTest && !["install", "i"].includes(command)) {
    return { frozen: false, informational: false, install: false };
  }
  index += 1;
  if (installTest) {
    state = consumeOptions(state, "install-test");
  } else {
    while (index < part.length && part[index] !== "--") {
      if (part[index]?.startsWith("-")) {
        state = consumeOptions(state, "install");
      } else {
        index += 1;
      }
    }
  }
  return {
    frozen: state.explicitFrozen && state.frozen && !state.fix,
    informational: state.informational,
    install: true,
  };
}

/**
 * @param {string[]} part
 * @returns {boolean} Whether a pnpm command is an install that does not name the frozen lockfile.
 */
function pnpmUnfrozenInstall(part) {
  const status = pnpmInstallStatus(part);
  return status.install && !status.informational && !status.frozen;
}

/**
 * @param {string[]} part
 * @returns {boolean} Whether a pnpm command is an install that names the frozen lockfile.
 */
function pnpmFrozenInstall(part) {
  const status = pnpmInstallStatus(part);
  return status.install && !status.informational && status.frozen;
}

// The pnpm command names and the launchers are defined above; the words a frozen install may run behind follow.
// Wrappers whose command is the first word after their own options, which the frozen install may run behind.
const CANONICAL_LAUNCHERS = new Set(["hippo", "env", "timeout", "mise", "sudo", "time", "command", "corepack", "nice"]);

/**
 * Whether a step keeps the shell that rule 4 relies on: the shell is absent or bash.
 * @param {Readonly<Record<string, unknown>>} step
 * @returns {boolean}
 */
function runsInBash(step) {
  return step.shell === undefined || step.shell === "bash";
}

/**
 * The leading words a frozen install may run behind: an assignment, or one of the canonical launchers.
 * @param {readonly string[]} part
 * @returns {number}
 */
function canonicalWidth(part) {
  const raw = part[0] ?? "";
  if (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(raw)) {
    return 1;
  }
  return CANONICAL_LAUNCHERS.has(executableName(raw)) ? commandPrefixWidth(part) : 0;
}

/**
 * The canonical frozen install: one simple command, optionally behind a canonical launcher or in a shell string that is
 * itself canonical, that runs pnpm install with the frozen lockfile. It has no operator, redirection, heredoc, or
 * substitution, so nothing can skip it, swallow its failure, or run beside it.
 * @param {string} text
 * @param {number} [depth]
 * @returns {boolean}
 */
function canonicalFrozenInstall(text, depth = 0) {
  if (depth > MAX_SHELL_DEPTH) {
    return false;
  }
  const scan = scanShell(text, 0, false);
  if (scan.unreadable || scan.operators > 0 || scan.substitutions.length > 0) {
    return false;
  }
  const segments = scan.segments.filter((segment) => segment.length > 0);
  if (segments.length !== 1) {
    return false;
  }
  let words = segments[0] ?? [];
  let width = canonicalWidth(words.map((word) => word.text));
  while (width > 0) {
    words = words.slice(width);
    width = canonicalWidth(words.map((word) => word.text));
  }
  const [first] = words;
  if (first?.dyn !== "") {
    return false;
  }
  const values = words.map((word) => word.text);
  const name = executableName(first.text);
  if (SHELL_NAMES.has(name)) {
    const payload = shellPayload(values);
    return typeof payload === "string" && canonicalFrozenInstall(payload, depth + 1);
  }
  return PNPM_COMMANDS.has(name.split("@")[0] ?? "") && pnpmFrozenInstall([name, ...values.slice(1)]);
}

/**
 * Checks a step's run text for the install forms rule 4 forbids. A step that runs an install runs the canonical frozen
 * install, and carries no continue-on-error: key or a shell other than bash.
 * @param {Readonly<Record<string, unknown>>} step
 * @param {string} where
 */
function checkInstallCommand(step, where) {
  const command = typeof step.run === "string" ? step.run : "";
  const parts = shellCommands(command);
  if (parts.some((part) => part[0] === UNREADABLE_SHELL)) {
    fail("4", `${where} runs a shell command string the checker cannot read`);
  }
  const installs = parts.some((part) => {
    const status = PNPM_LAUNCHER.test(part[0] ?? "") ? pnpmInstallStatus(part) : undefined;
    return status !== undefined && status.install && !status.informational;
  });
  const unfrozen = parts.some((part) => PNPM_LAUNCHER.test(part[0] ?? "") && pnpmUnfrozenInstall(part));
  const npm = parts.some((part) => part[0] === "npm" && part.slice(1).some((word) => NPM_INSTALL_WORDS.has(word)));
  const yarn = parts.some((part) => part[0] === "yarn" || part[0] === "yarnpkg");
  if (unfrozen) {
    fail("4", `${where} installs without --frozen-lockfile`);
  }
  if (npm || yarn) {
    fail("4", `${where} runs npm or yarn`);
  }
  if (installs && !unfrozen && !canonicalFrozenInstall(command)) {
    fail("4", `${where} runs pnpm install --frozen-lockfile in a form other than one simple command`);
  }
  if (installs && (Object.hasOwn(step, "continue-on-error") || !runsInBash(step))) {
    fail("4", `${where} gives an install step a continue-on-error: key or a shell other than bash`);
  }
}

/** @param {unknown} value
 * @returns {Record<string, unknown>} Mapping or an empty mapping.
 */
function mapping(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

/** @param {unknown} inputs
 * @param {string} name
 */
function checkNodeInput(inputs, name) {
  if (Object.hasOwn(mapping(inputs), "node-version")) {
    fail("6", `${name} sets a Node.js version outside mise`);
  }
}

// The retirement step of rule 4 runs the repository's script as its only command.
const RETIREMENT_RUN =
  './hippo run --class transactional --resource-tier light --disk-path . -- python3 -I -B scripts/retire-ci-node-npm.py "$(command -v mise)"';
// Keys that skip the retirement step or run it elsewhere, so the step carries none of them.
const RETIREMENT_SKIP_KEYS = ["if", "continue-on-error", "working-directory"];
// The frozen install follows the retirement step, which follows the provisioning step.
const INSTALL_OFFSET = 2;
// The mise commands that install, select, or upgrade a tool; a bare one provisions every pinned tool.
const MISE_PROVISIONING = new Set(["install", "i", "use", "u", "upgrade", "up"]);
// The mise commands that provision the tools they name, or every pinned tool when they name none. Each one is install,
// so none is exempt after a retirement.
const MISE_BOOTSTRAP = new Set(["bootstrap", "bs", "install-into"]);

/**
 * Whether a defaults mapping moves run steps to another shell or working directory.
 * @param {unknown} defaults
 * @returns {boolean}
 */
function movesRuns(defaults) {
  const run = mapping(mapping(defaults).run);
  return (run.shell !== undefined && run.shell !== "bash") || run["working-directory"] !== undefined;
}

/**
 * The kind of Node.js provisioning one mise command performs. A mise install, use, or upgrade of Node.js, or of a tool
 * list that names nothing, is install. An exec that runs a command installs the tools that command needs, so it is exec.
 * An unknown global option may take the subcommand as its value, so that command fails closed as install.
 * @param {readonly string[]} part
 * @returns {"install" | "exec" | ""}
 */
function miseProvisioning(part) {
  if (part[0] !== "mise") {
    return "";
  }
  const index = miseSubcommandIndex(part);
  if (index === -1) {
    return "install";
  }
  const subcommand = part[index] ?? "";
  const tokens = part.slice(index + 1);
  if (MISE_PROVISIONING.has(subcommand)) {
    return !tokens.includes("--dry-run") && !tokens.includes("-n") && toolListNamesNode(tokens) ? "install" : "";
  }
  if (MISE_EXEC.has(subcommand)) {
    const separator = tokens.indexOf("--");
    return toolListNamesNode(separator === -1 ? tokens : tokens.slice(0, separator)) ? "exec" : "";
  }
  return MISE_BOOTSTRAP.has(subcommand) && toolListNamesNode(tokens) ? "install" : "";
}

/**
 * The kind of Node.js provisioning a step performs, or "" when it performs none. setup-node, and a mise action whose
 * install_args name Node.js or name nothing, are install. A shell command is classified by miseProvisioning.
 * @param {Readonly<Record<string, unknown>>} step
 * @returns {"install" | "exec" | ""}
 */
function provisioningKind(step) {
  const uses = typeof step.uses === "string" ? step.uses.toLowerCase() : "";
  if (uses.startsWith("actions/setup-node@")) {
    return "install";
  }
  if (uses.startsWith("jdx/mise-action@")) {
    const args = mapping(step.with).install_args;
    const text = typeof args === "string" ? args : "";
    return toolListNamesNode(text.split(/\s+/u).filter((token) => token !== "")) ? "install" : "";
  }
  if (typeof step.run !== "string") {
    return "";
  }
  /** @type {"install" | "exec" | ""} */
  let kind = "";
  for (const part of shellCommands(step.run)) {
    const found = miseProvisioning(part);
    if (found === "install") {
      return "install";
    }
    if (found === "exec") {
      kind = "exec";
    }
  }
  return kind;
}

/**
 * Whether a step is the retirement step: its run text, without whole-line comments, is the retirement script alone.
 * @param {Readonly<Record<string, unknown>>} step
 * @returns {boolean}
 */
function isRetirementStep(step) {
  if (typeof step.run !== "string") {
    return false;
  }
  const lines = step.run
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
  return lines.join("\n") === RETIREMENT_RUN;
}

/**
 * @param {Readonly<Record<string, unknown>>} step
 * @returns {boolean} Whether a parsed step runs the canonical frozen install.
 */
function isFrozenInstallStep(step) {
  return typeof step.run === "string" && canonicalFrozenInstall(step.run);
}

/**
 * The checks on the frozen install that follows a retirement in a provisioning job.
 * @param {string} where
 * @param {Readonly<Record<string, unknown>> | undefined} install
 */
function checkFrozenInstallAfterRetirement(where, install) {
  if (install === undefined || !isFrozenInstallStep(install)) {
    fail("4", `${where} does not run pnpm install --frozen-lockfile directly after the retirement step`);
  } else if (Object.hasOwn(install, "working-directory")) {
    fail("4", `${where} gives the frozen install step a working-directory: key`);
  }
}

/**
 * Each job or composite action that provisions Node.js runs the retirement step directly after the provisioning step,
 * and the frozen pnpm install directly after that, all within the same step list. An exec that runs after a retirement
 * in the same job provisions nothing new, so it needs no retirement of its own.
 * @param {string} where
 * @param {readonly Readonly<Record<string, unknown>>[]} steps
 */
function checkNodeProvisioning(where, steps) {
  let retired = false;
  for (const [index, step] of steps.entries()) {
    const kind = provisioningKind(step);
    if (kind !== "" && !(kind === "exec" && retired)) {
      const retirement = steps[index + 1];
      if (retirement === undefined || !isRetirementStep(retirement)) {
        fail("4", `${where} provisions Node.js without the npm and npx retirement step directly after it`);
      } else if (RETIREMENT_SKIP_KEYS.some((key) => Object.hasOwn(retirement, key)) || !runsInBash(retirement)) {
        fail(
          "4",
          `${where} gives the retirement step an if:, continue-on-error:, working-directory:, or shell other than bash`
        );
      }
      checkFrozenInstallAfterRetirement(where, steps[index + INSTALL_OFFSET]);
    }
    if (isRetirementStep(step)) {
      retired = true;
    }
  }
}

/**
 * @param {unknown} value
 * @returns {value is readonly Readonly<Record<string, unknown>>[]} Whether a value is a list of mappings.
 */
function isStepList(value) {
  return Array.isArray(value) && value.every((item) => isRecord(item));
}

/**
 * Resolves YAML merge keys, so each mapping reads as the keys it holds after merging. An explicit key wins over a merged
 * one, and of several merged mappings the earlier one wins. A merge source that is not a mapping cannot be resolved, so
 * the caller fails closed.
 * @param {unknown} value
 * @param {Set<unknown>} [active] - The objects being resolved, to detect an alias that refers to itself.
 * @returns {unknown}
 */
function resolveMerges(value, active = new Set()) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (active.has(value)) {
    throw new TypeError("a YAML alias refers to itself");
  }
  active.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => resolveMerges(item, active));
    }
    if (!isRecord(value)) {
      return value;
    }
    /** @type {Record<string, unknown>} */
    const explicit = {};
    for (const [key, item] of Object.entries(value)) {
      if (key !== "<<") {
        explicit[key] = resolveMerges(item, active);
      }
    }
    if (!Object.hasOwn(value, "<<")) {
      return explicit;
    }
    const source = value["<<"];
    /** @type {Record<string, unknown>} */
    const merged = {};
    /** @type {readonly unknown[]} */
    const sources = Array.isArray(source) ? source : [source];
    for (const item of sources.toReversed()) {
      const resolved = resolveMerges(item, active);
      if (!isRecord(resolved)) {
        throw new TypeError("a merge key names a value that is not a mapping");
      }
      Object.assign(merged, resolved);
    }
    return { ...merged, ...explicit };
  } finally {
    active.delete(value);
  }
}

/**
 * The local actions a workflow or composite action names with uses: ./path, as paths from the repository root.
 * @param {Readonly<Record<string, unknown>>} document
 * @returns {string[]}
 */
function localActionPaths(document) {
  /** @type {string[]} */
  const found = [];
  const jobs = isRecord(document.jobs) ? Object.values(document.jobs) : [];
  const runs = isRecord(document.runs) ? [document.runs] : [];
  for (const job of [...jobs, ...runs]) {
    const steps = isRecord(job) && Array.isArray(job.steps) ? job.steps : [];
    for (const step of steps) {
      if (isRecord(step) && typeof step.uses === "string" && step.uses.startsWith("./")) {
        found.push(path.posix.normalize(step.uses.slice(PAIR).replace(/\/+$/u, "")));
      }
    }
  }
  return found;
}

/**
 * The files a local action path names: the path itself when it is a YAML file, otherwise its action file.
 * @param {string} actionPath
 * @returns {string[]}
 */
function actionFilesOf(actionPath) {
  return /\.ya?ml$/u.test(actionPath) ? [actionPath] : [`${actionPath}/action.yml`, `${actionPath}/action.yaml`];
}

/**
 * Parses each workflow and candidate action file. A workflow, or an action under .github/actions, must parse; any
 * other action.yml or action.yaml that does not parse is not an action, so it is ignored.
 * @param {readonly string[]} files
 * @returns {Map<string, Readonly<Record<string, unknown>>>}
 */
function loadDocuments(files) {
  /** @type {Map<string, Readonly<Record<string, unknown>>>} */
  const documents = new Map();
  for (const name of files.filter((file) => WORKFLOW.test(file) || ACTION.test(file))) {
    const strict = WORKFLOW.test(name) || COMPOSITE_DIR.test(name);
    /** @type {unknown} */
    let loaded;
    try {
      loaded = load(read(name));
    } catch {
      if (strict) {
        fail("4", `${name} has invalid YAML`);
      }
      continue;
    }
    /** @type {unknown} */
    let document;
    try {
      document = resolveMerges(loaded);
    } catch {
      if (strict) {
        fail("4", `${name} has YAML aliases or merge keys that the checker cannot resolve`);
      }
      continue;
    }
    if (isRecord(document)) {
      documents.set(name, document);
    } else if (strict) {
      fail("4", `${name} is not a YAML mapping`);
    }
  }
  return documents;
}

/**
 * The entries of one parsed file to check: each job of a workflow, or the composite action's runs mapping. A file that
 * must be an action but has no runs mapping fails here.
 * @param {string} name
 * @param {Readonly<Record<string, unknown>>} document
 * @param {ReadonlySet<string>} referenced
 * @returns {{where: string, job: unknown, defaults: readonly unknown[]}[]}
 */
function entriesOf(name, document, referenced) {
  if (WORKFLOW.test(name)) {
    if (!isRecord(document.jobs)) {
      fail("4", `${name} has no jobs mapping`);
      return [];
    }
    return Object.entries(document.jobs).map(([jobName, job]) => ({
      defaults: [document.defaults, mapping(job).defaults],
      job,
      where: `${name} job ${jobName}`,
    }));
  }
  if (!isRecord(document.runs)) {
    if (COMPOSITE_DIR.test(name) || referenced.has(name)) {
      fail("4", `${name} is not a composite action with a runs mapping`);
    }
    return [];
  }
  return [{ defaults: [], job: document.runs, where: name }];
}

/**
 * Checks one job or composite action: its inputs, its provisioning order, its run defaults, and each step's commands.
 * @param {string} name
 * @param {{where: string, job: unknown, defaults: readonly unknown[]}} entry
 */
function checkEntry(name, entry) {
  const { job, where, defaults } = entry;
  if (!isRecord(job)) {
    fail("4", `${where} is not a mapping`);
    return;
  }
  checkNodeInput(job.with, name);
  const { steps } = job;
  if (steps === undefined) {
    return;
  }
  if (!isStepList(steps)) {
    fail("4", `${where} has steps that are not a list of mappings`);
    return;
  }
  checkNodeProvisioning(where, steps);
  if (steps.some((step) => provisioningKind(step) !== "") && defaults.some((value) => movesRuns(value))) {
    fail("4", `${where} sets run defaults that move a job which provisions Node.js`);
  }
  for (const step of steps) {
    if (typeof step.run === "string") {
      checkInstallCommand(step, name);
    }
    checkNodeInput(step.with, name);
  }
}

/**
 * A workflow is checked as a workflow, and a composite action as one. Local uses: paths and the .github/actions location
 * decide which files are actions, so an action.yml that a workflow names must parse as one.
 * @param {readonly string[]} files
 */
function checkWorkflows(files) {
  const documents = loadDocuments(files);
  /** @type {Set<string>} */
  const referenced = new Set();
  for (const document of documents.values()) {
    for (const actionPath of localActionPaths(document)) {
      for (const file of actionFilesOf(actionPath)) {
        referenced.add(file);
      }
    }
  }
  for (const [name, document] of documents) {
    if (!WORKFLOW.test(name) && !isRecord(document.runs) && !COMPOSITE_DIR.test(name) && !referenced.has(name)) {
      continue;
    }
    for (const entry of entriesOf(name, document, referenced)) {
      checkEntry(name, entry);
    }
  }
}

/**
 * @param {string} image
 * @param {string | null} nodeVersion
 * @param {string} where
 */
function checkNodeImage(image, nodeVersion, where) {
  const official = OFFICIAL_NODE_IMAGE.exec(image);
  if (official === null) {
    return;
  }
  const [tag, digest, ...extra] = image.slice(official[0].length).split("@");
  const version = NODE_IMAGE_TAG.exec(tag ?? "")?.groups?.version;
  if (nodeVersion === null || version !== nodeVersion) {
    fail("14", `${where} names ${image}, not the .mise.toml node version`);
  }
  if (digest !== undefined && (!IMAGE_DIGEST.test(digest) || extra.length > 0)) {
    fail("14", `${where} has an invalid Node image SHA-256 digest`);
  }
}

/**
 * @param {readonly string[]} files
 * @param {string | null} nodeVersion
 */
function checkDockerfiles(files, nodeVersion) {
  for (const name of files.filter((file) => DOCKERFILE.test(file))) {
    /** @type {Set<string>} */
    const stages = new Set();
    const lines = read(name)
      .replaceAll(/\\\r?\n/gu, " ")
      .split("\n");
    for (const [index, line] of lines.entries()) {
      const run = /^\s*RUN\s+(?<command>.*)$/iu.exec(line);
      for (const part of shellCommands(run?.groups?.command ?? "")) {
        const command = part.join(" ");
        if (/^apt(?:-get)?\s+(?:-[^\s]+\s+)*install\b.*?\snodejs(?=\s|[=:]|$)/iu.test(command)) {
          fail("14", `${name}:${index + 1} installs Node.js through apt`);
        }
        if (
          /^(?:curl|wget)\b.*https?:\/\/nodejs\.org\/dist\/[^\s]+\/node-v[^\s]+\.(?:tar\.(?:xz|gz)|zip|msi|exe)/iu.test(
            command
          ) ||
          /^(?:(?:mise|volta)\s+install\s+node(?:@|\s|$)|nvm\s+install\s+(?:node|v?\d))/iu.test(command)
        ) {
          fail("14", `${name}:${index + 1} installs Node.js outside the official image`);
        }
      }
      const from = FROM_IMAGE.exec(line)?.groups;
      const image = from?.image;
      if (image !== undefined && !stages.has(image.toLowerCase())) {
        checkNodeImage(image, nodeVersion, `${name}:${index + 1}`);
      }
      if (from?.stage !== undefined) {
        stages.add(from.stage.toLowerCase());
      }
    }
  }
}

/**
 * @param {readonly string[]} files
 */
function checkSources(files) {
  for (const name of files) {
    if (SUPPRESSION_FILE.test(name)) {
      fail("8", `${name} is a bulk suppression or baseline file`);
    }
    if (!SOURCE.test(name)) {
      continue;
    }
    for (const [index, line] of read(name).split("\n").entries()) {
      if (DIRECTIVE.test(line) && !DIRECTIVE_FORM.test(line)) {
        fail("8", `${name}:${index + 1} is a disable directive without one rule and a reason`);
      }
    }
  }
}

/**
 * The class letter of the heading that governs the line at index, or null when no heading does. The walk up passes
 * only reason comments, structure lines, and earlier off rules of the same group; a blank line or any other line ends it.
 * @param {readonly string[]} lines
 * @param {number} index
 * @returns {string | null}
 */
function headingAbove(lines, index) {
  for (let above = index - 1; above >= 0; above -= 1) {
    const text = lines[above] ?? "";
    const heading = CLASS_HEADING.exec(text);
    if (heading?.groups?.letter !== undefined) {
      return heading.groups.letter;
    }
    if (LABEL_HEADING.test(text)) {
      return null;
    }
    if (text.trim() === "") {
      return null;
    }
    if (COMMENT.test(text) || STRUCTURE.test(text) || [...text.matchAll(OFF_RULE)].length > 0) {
      continue;
    }
    return null;
  }
  return null;
}

/**
 * @param {readonly string[]} lines
 * @param {number} index
 * @param {string} where
 */
function checkReason(lines, index, where) {
  const reason = lines[index - 1] ?? "";
  if (!COMMENT.test(reason) || LABEL_HEADING.test(reason)) {
    fail("13", `${where} has no one-line reason directly above it`);
    return;
  }
  const before = lines[index - REASON_GAP] ?? "";
  if (COMMENT.test(before) && !LABEL_HEADING.test(before)) {
    fail("13", `${where} has a reason that runs past one line`);
  }
}

/**
 * @param {readonly string[]} files
 */
function checkOxlintConfig(files) {
  if (!files.includes(".oxlintrc.json")) {
    fail("7", ".oxlintrc.json is not tracked");
    return;
  }
  const lines = read(".oxlintrc.json").split("\n");
  const categories = /"categories":\s*\{(?<body>[^}]*)\}/u.exec(lines.join("\n"))?.groups?.body ?? "";
  for (const category of CATEGORIES) {
    if (!new RegExp(`"${category}":\\s*"error"`, "u").test(categories)) {
      fail("7", `the oxlint category ${category} is not error`);
    }
  }
  const overridesAt = lines.findIndex((text) => /^\s*"overrides"\s*:/u.test(text));
  for (const [index, line] of lines.entries()) {
    const label = LABEL_HEADING.exec(line);
    if (label !== null && !CLASS_HEADING.test(line)) {
      fail("13", `.oxlintrc.json:${index + 1} opens a heading that is not one of the classes (a) to (e)`);
    }
    if ([...line.matchAll(OFF_RULE)].length === 0) {
      continue;
    }
    const where = `.oxlintrc.json:${index + 1}`;
    const letter = headingAbove(lines, index);
    if (letter === null) {
      fail("13", `${where} turns a rule off with no class heading above it`);
      continue;
    }
    checkReason(lines, index, where);
    if (letter === "c") {
      const scoped =
        overridesAt !== -1 &&
        index > overridesAt &&
        lines.slice(overridesAt, index).some((text) => /"files"\s*:/u.test(text));
      if (!scoped) {
        fail("13", `${where} is a class (c) rule outside a scoped override`);
      }
    }
  }
}

const files = tracked();
const pkg = parseRecord(read("package.json"));
checkPackage(files, pkg);
const nodeVersion = checkMise(files, pkg);
checkWorkflows(files);
checkDockerfiles(files, nodeVersion);
checkSources(files);
checkOxlintConfig(files);
checkTypeCheck(files);
for (const name of files.filter((file) => FORMATTER_FILE.test(file))) {
  fail("9", `${name} configures a formatter or linter the convention retires`);
}

if (failures.length > 0) {
  for (const failure of failures) {
    process.stderr.write(`${failure}\n`);
  }
  process.exitCode = 1;
} else {
  process.stdout.write(
    `js-toolchain: rules 1-3, 6-9, 14, and 15 hold, and rule 4 install checks and rule 13 heading, reason, and scope checks hold, over ${files.length} tracked files\n`
  );
}
