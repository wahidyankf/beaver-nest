// Checks the mechanical rules of the JavaScript Toolchain Convention over the tracked tree: the pins, the lockfile, the
// CI install commands, the Node.js and pnpm version sources, the Dockerfile Node image, the disable directives, the
// type-check configuration, and the oxlint categories and exception classes. The convention is
// repo-governance/conventions/structure/javascript-toolchain.md. The js-toolchain gate runs this at the pull-request
// surface. It reads tracked files only, so a local file that Git does not track can neither pass nor fail it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const PNPM_PIN = /^pnpm@\d+\.\d+\.\d+$/u;
const EXACT_VERSION = /^\d+\.\d+\.\d+$/u;
const NODE_PIN = /^node\s*=\s*"(?<version>\d+\.\d+\.\d+)"\s*$/mu;
const MISE_PNPM_PIN = /^pnpm\s*=\s*"(?<version>\d+\.\d+\.\d+)"\s*$/mu;
const MIN_RELEASE_AGE = /^minimumReleaseAge:\s*10080\s*$/mu;
const DIRECTIVE = /(?:oxlint|eslint)-disable/u;
const DIRECTIVE_FORM = /(?:oxlint|eslint)-disable-(?:next-)?line\s+[^\s,]+\s+--\s+\S/u;
// A class heading is a comment line that opens with one of the six classes, and nothing else.
const CLASS_HEADING = /^\s*\/\/\s*\((?<letter>[a-f])\)\s/u;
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
const FROM_IMAGE = /^\s*FROM\s+(?<image>\S+)/iu;
const DOCKERFILE = /(?:^|\/)Dockerfile(?:\.[^/]*)?$/u;
const WORKFLOW = /^\.github\/workflows\/.+\.ya?ml$/u;
const MAX_COLUMNS = 120;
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
  const out = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" });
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
 * @param {readonly string[]} files
 */
function checkWorkflows(files) {
  for (const name of files.filter((file) => WORKFLOW.test(file))) {
    for (const [index, line] of read(name).split("\n").entries()) {
      const where = `${name}:${index + 1}`;
      if (/\bpnpm install\b/u.test(line) && !/--frozen-lockfile\b/u.test(line)) {
        fail("4", `${where} installs without --frozen-lockfile`);
      }
      if (/(?:^|[\s;&|])npm\s+(?:ci|install|i)\b|\byarn\b/u.test(line)) {
        fail("4", `${where} runs npm or yarn`);
      }
      if (/\bnode-version\s*:/u.test(line)) {
        fail("6", `${where} sets a Node.js version outside mise`);
      }
    }
  }
}

/**
 * @param {readonly string[]} files
 * @param {string | null} nodeVersion
 */
function checkDockerfiles(files, nodeVersion) {
  for (const name of files.filter((file) => DOCKERFILE.test(file))) {
    for (const [index, line] of read(name).split("\n").entries()) {
      const image = FROM_IMAGE.exec(line)?.groups?.image;
      if (image === undefined || !image.startsWith("node:")) {
        continue;
      }
      const [reference] = image.split("@");
      if (nodeVersion === null || reference !== `node:${nodeVersion}`) {
        fail("14", `${name}:${index + 1} names ${reference}, not the .mise.toml node version`);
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
      fail("13", `.oxlintrc.json:${index + 1} opens a heading that is not one of the classes (a) to (f)`);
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
  process.stdout.write(`js-toolchain: rules 1-4, 6-9, 13, 14, and 15 hold over ${files.length} tracked files\n`);
}
