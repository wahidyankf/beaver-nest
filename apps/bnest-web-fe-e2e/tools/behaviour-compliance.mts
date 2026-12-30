import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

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
// The exemption comment sits on the line above its tag, and line numbers start at 1.
const COMMENT_LINE_OFFSET = 2;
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

// The state after one line, and the errors that line revealed.
interface LineOutcome {
  readonly state: FeatureState;
  readonly errors: readonly string[];
}

function startsStep(keyword: "When" | "Then", line: string): boolean {
  return line.toLowerCase().startsWith(`${keyword.toLowerCase()} `);
}

function finishScenario(resourceName: string, state: FeatureState): string[] {
  if (state.currentScenario === undefined) {
    return [];
  }

  const errors: string[] = [];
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

function validateTagLine(
  resourceName: string,
  line: string,
  lineNumber: number,
): {
  readonly tags: readonly TagReference[];
  readonly errors: readonly string[];
} {
  const names = line
    .split(/\s+/u)
    .filter((part) => part.startsWith("@"))
    .map((part) => part.slice(1));
  return {
    errors: names
      .filter((name) => forbiddenTags.has(name))
      .map(
        (name) =>
          `${resourceName}:${lineNumber}: @${name} is forbidden; unit has no exemption and higher layers use the layer-specific @integration-exempt and @e2e-exempt tags.`,
      ),
    tags: names.map((name) => ({ line: lineNumber, name })),
  };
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
  const comment = exemptionCommentPattern.exec(
    lines[exemption.line - COMMENT_LINE_OFFSET]?.trim() ?? "",
  )?.groups;
  const layer = exemption.name.replace("-exempt", "");
  if (comment === undefined || comment["layer"] !== layer) {
    return [
      `${resourceName}:${exemption.line}: @${exemption.name} requires the immediately preceding comment ` +
        `'# Exemption(${layer}): <reason>; alternative-proof: <Nx target/scenario>'.`,
    ];
  }
  const errors: string[] = [];
  if (invalidReasonPattern.test(comment["reason"] ?? "")) {
    errors.push(
      `${resourceName}:${exemption.line}: an exemption cannot be justified by difficulty, speed, cost, flakiness, or missing implementation.`,
    );
  }
  if (
    !/^[a-z0-9-]+:test(?::[a-z0-9-]+)*\s+\/\s+\S/iu.test(comment["proof"] ?? "")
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
  const exemptions = pending.filter(({ name }: TagReference) =>
    exemptionTags.has(name),
  );
  if (exemptions.length === 0) {
    return [];
  }
  const errors = exemptions.flatMap((tag: TagReference) =>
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
      const tagLine = validateTagLine(resourceName, trimmed, lineNumber);
      errors.push(...tagLine.errors);
      pending.push(...tagLine.tags);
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
  const direct: string[] = [];
  const nested: Promise<string[]>[] = [];
  for (const entry of entries) {
    const entryPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      nested.push(findFiles(entryPath, predicate));
    } else if (entry.isFile() && predicate(entry.name)) {
      direct.push(entryPath);
    }
  }
  const nestedFiles = await Promise.all(nested);

  return [...direct, ...nestedFiles.flat()].toSorted();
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
