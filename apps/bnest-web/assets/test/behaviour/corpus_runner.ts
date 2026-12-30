// The corpus runner: a behaviour corpus is a feature file and the step bindings that serve it. Each scenario tagged for
// the corpus must bind every step to exactly one binding, and every binding must be used; then each scenario runs its
// steps in order, and the corpus gets its afterScenario after each scenario.

import { readFileSync } from "node:fs";
import {
  AstBuilder,
  GherkinClassicTokenMatcher,
  Parser,
  compile,
} from "@cucumber/gherkin";
import { IdGenerator } from "@cucumber/messages";
import type { Pickle } from "@cucumber/messages";
import {
  CucumberExpression,
  ParameterTypeRegistry,
} from "@cucumber/cucumber-expressions";
import { describe, expect, it } from "vitest";
import type { StepContext, StepDefinition } from "./family_chat.steps";
import { must } from "../support/boundary";

function parsePickles(source: string, uri: string): readonly Pickle[] {
  const newId = IdGenerator.incrementing();
  const builder = new AstBuilder(newId);
  const matcher = new GherkinClassicTokenMatcher();
  const parser = new Parser(builder, matcher);
  const gherkinDocument = parser.parse(source);
  gherkinDocument.uri = uri;
  return compile(gherkinDocument, uri, newId);
}

interface CompiledStep {
  readonly definition: StepDefinition;
  // Only its matcher: the runner reads which step texts the expression matches and the arguments it captures.
  readonly expression: Pick<CucumberExpression, "match">;
}

/** The parts of a compiled Gherkin step (a `PickleStep`) the runner reads. */
interface ScenarioStep {
  readonly text: string;
  readonly type?: string;
  readonly argument?: Readonly<{ docString?: Readonly<{ content: string }> }>;
}

/** The parts of a compiled Gherkin scenario (a `Pickle`) the runner reads. */
interface Scenario {
  readonly name: string;
  readonly steps: readonly ScenarioStep[];
}

export interface Corpus {
  // The feature file name, as the suite titles show it.
  readonly feature: string;
  readonly featurePath: string;
  // The tag that hands a scenario to this harness, without its `@`.
  readonly tag: string;
  // Who owns the tagged scenarios, as the suite titles show it.
  readonly owner: string;
  readonly steps: readonly StepDefinition[];
  // Runs after every scenario, whether it passed or not.
  readonly afterScenario: () => void | Promise<void>;
}

// Requires every step of every pickle tagged `corpus.tag` to match exactly one of
// `corpus.steps` (zero undefined, zero ambiguous, zero unused), then executes each
// pickle's steps in order against a shared context.
type Pickles = readonly Scenario[];
type MatchSteps = (text: string) => CompiledStep[];

/**
 * The compiled step bindings, and the lookup from a step's text to the bindings that match it.
 * @param {Corpus} corpus - The corpus to run.
 * @returns {{ compiledSteps: readonly CompiledStep[]; matchingSteps: MatchSteps }} The compiled bindings and their lookup.
 */
function compileBindings(corpus: Corpus): {
  compiledSteps: readonly CompiledStep[];
  matchingSteps: MatchSteps;
} {
  const registry = new ParameterTypeRegistry();
  const compiledSteps: readonly CompiledStep[] = corpus.steps.map(
    (definition) => ({
      definition,
      expression: new CucumberExpression(definition.expression, registry),
    }),
  );

  const matchingSteps = (text: string): CompiledStep[] =>
    compiledSteps.filter(
      (compiled) => compiled.expression.match(text) !== null,
    );
  return { compiledSteps, matchingSteps };
}

/**
 * The scenarios of the feature file that carry the corpus's tag.
 * @param {Corpus} corpus - The corpus to run.
 * @returns {Pickles} The tagged scenarios.
 */
function scenariosFor(corpus: Corpus): Pickles {
  return parsePickles(
    readFileSync(corpus.featurePath, "utf8"),
    corpus.featurePath,
  ).filter((pickle) =>
    pickle.tags.some((tag) => tag.name.replace(/^@/u, "") === corpus.tag),
  );
}

/**
 * Throws unless a step text matches exactly one binding: a step with none, or with several, fails the corpus.
 * @param {Corpus} corpus - The corpus being checked.
 * @param {Scenario} pickle - The scenario the step belongs to.
 * @param {string} stepText - The step text.
 * @param {readonly unknown[]} matches - The bindings that match it.
 */
function assertBindsOnce(
  corpus: Corpus,
  pickle: Scenario,
  stepText: string,
  matches: readonly unknown[],
): void {
  if (matches.length === 0) {
    throw new Error(
      `${corpus.featurePath}: scenario ${JSON.stringify(pickle.name)}, ` +
        `step ${JSON.stringify(stepText)} has no matching binding`,
    );
  }
  if (matches.length > 1) {
    throw new Error(
      `${corpus.featurePath}: scenario ${JSON.stringify(pickle.name)}, ` +
        `step ${JSON.stringify(stepText)} matches ${matches.length} bindings`,
    );
  }
}

function describeBindingCoverage(
  corpus: Corpus,
  pickles: Pickles,
  compiledSteps: readonly CompiledStep[],
  matchingSteps: MatchSteps,
  title: string,
): void {
  describe(`${title} binding coverage`, () => {
    it(`discovers at least one ${corpus.owner} scenario`, () => {
      expect(pickles.length).toBeGreaterThan(0);
    });

    for (const pickle of pickles) {
      it(`every step binds exactly once: ${pickle.name}`, () => {
        for (const pickleStep of pickle.steps) {
          const matches = matchingSteps(pickleStep.text);
          assertBindsOnce(corpus, pickle, pickleStep.text, matches);
        }
      });
    }

    it("has no unused step bindings", () => {
      const used = new Set<string>();
      for (const pickle of pickles) {
        for (const pickleStep of pickle.steps) {
          for (const compiled of matchingSteps(pickleStep.text)) {
            used.add(compiled.definition.expression);
          }
        }
      }
      const unused = compiledSteps
        .map((compiled) => compiled.definition.expression)
        .filter((expression) => !used.has(expression));
      expect(unused).toEqual([]);
    });
  });
}

/**
 * Runs one scenario's steps in order, each through its single matching binding, then the corpus's afterScenario.
 * @param {Corpus} corpus - The corpus being run.
 * @param {Scenario} pickle - The scenario to run.
 * @param {MatchSteps} matchingSteps - The lookup from step text to bindings.
 */
async function runScenario(
  corpus: Corpus,
  pickle: Scenario,
  matchingSteps: MatchSteps,
): Promise<void> {
  let context: StepContext = {};
  try {
    for (const pickleStep of pickle.steps) {
      const [match] = matchingSteps(pickleStep.text);
      if (match === undefined) {
        throw new Error(
          `no binding for step ${JSON.stringify(pickleStep.text)}`,
        );
      }
      // A step with a doc string gets it as its last argument, as playwright-bdd and ExBdd pass it.
      const docString = pickleStep.argument?.docString?.content;
      const expressionArgs = must(
        match.expression.match(pickleStep.text),
        "match.expression\n              .match(pickleStep.text)",
      )
        // oxlint-disable-next-line unicorn/no-useless-undefined -- getValue requires its thisObj argument
        .map((argument) => String(argument.getValue(undefined)));
      const args =
        docString === undefined
          ? expressionArgs
          : [...expressionArgs, docString];
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- each result is recorded in order and feeds the next step
        context = await match.definition.handler(context, ...args);
      } catch (error) {
        // Names the failing step, so a failure (and a killed mutant)
        // is attributed to the Given, When, or Then that observed it.
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(
          `Step failed (${pickleStep.type ?? "Unknown"}): ${pickleStep.text}\n${reason}`,
          { cause: error },
        );
      }
    }
  } finally {
    await corpus.afterScenario();
  }
}

function describeScenarioExecution(
  corpus: Corpus,
  pickles: Pickles,
  matchingSteps: MatchSteps,
  title: string,
): void {
  describe(`${title} scenario execution`, () => {
    for (const pickle of pickles) {
      it(pickle.name, async () => runScenario(corpus, pickle, matchingSteps));
    }
  });
}

export function verifyCorpus(corpus: Corpus): void {
  const { compiledSteps, matchingSteps } = compileBindings(corpus);
  const pickles = scenariosFor(corpus);
  const title = `${corpus.feature}: ${corpus.owner} (@${corpus.tag})`;
  describeBindingCoverage(corpus, pickles, compiledSteps, matchingSteps, title);
  describeScenarioExecution(corpus, pickles, matchingSteps, title);
}
