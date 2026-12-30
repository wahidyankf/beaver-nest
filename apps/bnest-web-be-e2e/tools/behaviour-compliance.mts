import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

// Tag lines are 1-based, so the line above a tag is at index line - 2.
const LINE_ABOVE_OFFSET = 2;

const scenarioPattern = /^(?:Scenario(?: Outline| Template)?|Example):/iu;
const exemptionTags = new Set(["integration-exempt", "e2e-exempt"]);
const forbiddenTags = new Set([
  "unit-exempt",
  "no-unit",
  "no-integration",
  "no-e2e",
]);
const exemptionCommentPattern =
  /^# Exemption\((?<layer>integration|e2e)\): (?<reason>.+); alternative-proof: (?<proof>.+)$/u;
const invalidReasonPattern =
  /\b(?:hard|slow|flaky|cost(?:ly)?|expensive|not yet implemented|todo)\b/iu;

interface FeatureState {
  readonly currentScenario?: string;
  readonly hasFeature: boolean;
  readonly hasThen: boolean;
  readonly hasWhen: boolean;
  readonly insideDocString: boolean;
  readonly scenarioCount: number;
}

// The state after one line, and the errors of the scenario that line closed.
interface LineOutcome {
  readonly state: FeatureState;
  readonly errors: readonly string[];
}

function startsStep(keyword: "When" | "Then", line: string): boolean {
  return line.toLowerCase().startsWith(`${keyword.toLowerCase()} `);
}

function finishScenario(resourceName: string, state: FeatureState): string[] {
  const errors: string[] = [];
  if (state.currentScenario === undefined) {
    return errors;
  }

  if (!state.hasWhen) {
    errors.push(
      `${resourceName}: ${state.currentScenario} requires a When step.`,
    );
  }

  if (!state.hasThen) {
    errors.push(
      `${resourceName}: ${state.currentScenario} requires a Then step.`,
    );
  }
  return errors;
}

function inspectLine(
  resourceName: string,
  state: FeatureState,
  line: string,
): LineOutcome {
  const trimmed = line.trim();

  if (trimmed.startsWith('"""') || trimmed.startsWith("```")) {
    return {
      errors: [],
      state: { ...state, insideDocString: !state.insideDocString },
    };
  }

  if (state.insideDocString || trimmed.startsWith("#")) {
    return { errors: [], state };
  }

  if (trimmed.toLowerCase().startsWith("feature:")) {
    return { errors: [], state: { ...state, hasFeature: true } };
  }
  if (scenarioPattern.test(trimmed)) {
    return {
      errors: finishScenario(resourceName, state),
      state: {
        ...state,
        currentScenario: trimmed,
        hasThen: false,
        hasWhen: false,
        scenarioCount: state.scenarioCount + 1,
      },
    };
  }
  if (state.currentScenario !== undefined && startsStep("When", trimmed)) {
    return { errors: [], state: { ...state, hasWhen: true } };
  }
  if (state.currentScenario !== undefined && startsStep("Then", trimmed)) {
    return { errors: [], state: { ...state, hasThen: true } };
  }
  return { errors: [], state };
}

// The tag names a tag line carries, without their @.
function tagNames(line: string): string[] {
  return line
    .split(/\s+/u)
    .filter((part) => part.startsWith("@"))
    .map((part) => part.slice(1));
}

function forbiddenTagErrors(
  resourceName: string,
  names: readonly string[],
  lineNumber: number,
): string[] {
  return names
    .filter((name) => forbiddenTags.has(name))
    .map(
      (name) =>
        `${resourceName}:${lineNumber}: @${name} is forbidden; unit has no exemption and higher layers use the layer-specific @integration-exempt and @e2e-exempt tags.`,
    );
}

function gherkinDeclaration(line: string): boolean {
  return /^(?:Feature|Rule|Background|Scenario(?: Outline| Template)?|Examples?|Example):/iu.test(
    line,
  );
}

function documentedExemptionErrors(
  resourceName: string,
  lines: readonly string[],
  exemption: TagReference,
): string[] {
  const match = exemptionCommentPattern.exec(
    lines[exemption.line - LINE_ABOVE_OFFSET]?.trim() ?? "",
  );
  const layer = exemption.name.replace("-exempt", "");
  if (match === null || match.groups?.["layer"] !== layer) {
    return [
      `${resourceName}:${exemption.line}: @${exemption.name} requires the immediately preceding comment ` +
        `'# Exemption(${layer}): <reason>; alternative-proof: <Nx target/scenario>'.`,
    ];
  }
  const errors: string[] = [];
  if (invalidReasonPattern.test(match.groups["reason"] ?? "")) {
    errors.push(
      `${resourceName}:${exemption.line}: an exemption cannot be justified by difficulty, speed, cost, flakiness, or missing implementation.`,
    );
  }
  if (
    !/^[a-z0-9-]+:test(?::[a-z0-9-]+)*\s+\/\s+\S/iu.test(
      match.groups["proof"] ?? "",
    )
  ) {
    errors.push(
      `${resourceName}:${exemption.line}: alternative-proof must name an Nx test target and scenario after ' / '.`,
    );
  }
  return errors;
}

function declarationErrors(
  resourceName: string,
  lines: readonly string[],
  pending: readonly TagReference[],
  declaration: string,
  lineNumber: number,
): string[] {
  const exemptions = pending.filter(({ name }) => exemptionTags.has(name));
  if (exemptions.length === 0) {
    return [];
  }
  const errors = exemptions.flatMap((tag) =>
    documentedExemptionErrors(resourceName, lines, tag),
  );
  if (!scenarioPattern.test(declaration)) {
    errors.push(
      `${resourceName}:${lineNumber}: exemption tags may only annotate a Scenario or Scenario Outline.`,
    );
  }
  return errors;
}

function validateExemptionPolicy(
  resourceName: string,
  source: string,
): string[] {
  const errors: string[] = [];
  const lines = source
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .split("\n");
  let pending: TagReference[] = [];

  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    const lineNumber = index + 1;
    if (trimmed.startsWith("@")) {
      const names = tagNames(trimmed);
      errors.push(...forbiddenTagErrors(resourceName, names, lineNumber));
      pending.push(...names.map((name) => ({ line: lineNumber, name })));
      continue;
    }
    if (gherkinDeclaration(trimmed)) {
      errors.push(
        ...declarationErrors(resourceName, lines, pending, trimmed, lineNumber),
      );
      pending = [];
      continue;
    }
    if (trimmed !== "" && !trimmed.startsWith("#") && pending.length > 0) {
      errors.push(
        `${resourceName}:${lineNumber}: tags must be followed by their Gherkin declaration.`,
      );
      pending = [];
    }
  }

  if (pending.length > 0) {
    errors.push(
      `${resourceName}: dangling tags are not attached to a scenario.`,
    );
  }
  return errors;
}

export function validateFeatureSource(
  resourceName: string,
  source: string,
): string[] {
  const errors: string[] = [];
  let state: FeatureState = {
    hasFeature: false,
    hasThen: false,
    hasWhen: false,
    insideDocString: false,
    scenarioCount: 0,
  };

  for (const line of source
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .split("\n")) {
    const outcome = inspectLine(resourceName, state, line);
    errors.push(...outcome.errors);
    ({ state } = outcome);
  }

  errors.push(
    ...finishScenario(resourceName, state),
    ...validateExemptionPolicy(resourceName, source),
  );

  if (!state.hasFeature) {
    errors.push(`${resourceName}: missing Feature: declaration.`);
  }

  if (state.scenarioCount === 0) {
    errors.push(`${resourceName}: feature must contain at least one scenario.`);
  }

  return errors;
}

interface TagReference {
  readonly line: number;
  readonly name: string;
}

export async function findFiles(
  root: string,
  predicate: (fileName: string) => boolean,
): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const matches: string[] = [];
  const directories: string[] = [];
  for (const entry of entries) {
    const entryPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      directories.push(entryPath);
    } else if (entry.isFile() && predicate(entry.name)) {
      matches.push(entryPath);
    }
  }
  const nested = await Promise.all(
    directories.map(async (directory) => findFiles(directory, predicate)),
  );

  return [...matches, ...nested.flat()].toSorted();
}

export async function validateFeatureFiles(
  featureFiles: readonly string[],
): Promise<string[]> {
  const results = await Promise.all(
    featureFiles.map(async (featureFile) =>
      validateFeatureSource(featureFile, await readFile(featureFile, "utf8")),
    ),
  );

  return results.flat();
}
