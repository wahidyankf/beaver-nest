# Software Quality Enforcement

Apply this map to every repository change. Linked standards own detailed requirements; this document owns enforcement
classification and routing.

## Enforcement Classes

- **Required gate:** automated completion blocker.
- **Commit gate:** automatic `git commit` blocker.
- **Push gate:** automatic `git push` blocker.
- **Scheduled detection:** cadence-based detection that never retroactively blocks a push.
- **Required evidence:** blocking human or agent review, not automation.
- **Runtime guard:** fails closed before unsafe test or deployment work.

Every applicable rule must truthfully name its class and route; missing automation never weakens it.

A row applies when a change can alter its outcome, boundary, artifact, or mechanism. Run its narrowest targets and
record evidence before completion; scheduled coverage never replaces local proof.

Preserve applicable rows, results, and outstanding evidence through compaction or handoff under
[governance continuity](../principles/governance-continuity.md); reload this map before resuming.

## Enforcement Map

Each row reads **outcome** (canonical rule): route — when.

- **Compilable, typed, lint-clean source** ([Quality gates](quality-gates.md)): **Commit gate:**
  [pre-commit](../../.husky/pre-commit) formats staged files
  and refuses forbidden paths. **Required gate:** project `test:quick` composes
  `typecheck` and `lint`. **Push gate:** [pre-push](../conventions/push-hook-verification.md) runs the leak scan; quick
  runs at pull-request (C6). — Affected development, commit, and push.
- **Test-first application and library delivery** ([TDD](test-driven-development.md) and
  [red–green–refactor](../workflows/quality/red-green-refactor.md)): **Required evidence:** task or plan records test
  path, Nx target, expected behavioural RED before implementation, final GREEN, and REFACTOR-green. Automation proves
  final state, not ordering. — New or changed application/library behaviour, bug fixes, and any observed flake; pure
  refactors start green.
- **Mandatory unit behaviour and 99% line coverage** ([Quality gates](quality-gates.md)): **Required gate:** `test:unit`
  with 99% through `test:quick` at pull-request. **Push gate:** none (C6). Dedicated E2E harnesses are a target
  exception, not a unit exemption for their owner. — Every affected production behaviour.
- **Real local-boundary behaviour** ([Quality gates](quality-gates.md)): **Required gate:** applicable
  `test:integration`, at pull-request, without a coverage threshold. No scheduled run and no push gate. — Affected
  local-boundary completion and every pull request.
- **Public browser, process, and HTTP API journeys** ([E2E](end-to-end-testing.md) and [API testing](api-testing.md)):
  **Required gate:** affected `test:e2e`. **Required evidence:** `curl` every affected REST/GraphQL operation.
  **Scheduled detection:** complete E2E runs twice daily. No quick or push gate. — Affected public-boundary completion
  and twice daily.
- **Exact Gherkin corpus, bindings, adapters, and valid exemptions**
  ([BDD](behaviour-driven-development.md)): **Required gate:** each `test:behaviour:coverage` via `test:quick` at
  pull-request; E2E depends on it. **Push gate:** none (C6). — Every affected behaviour owner or adapter.
- **Substantive Gherkin implementation with independent evidence** ([BDD](behaviour-driven-development.md)): **Required
  evidence:** an agent performs the [one-by-one implementation
  review](../workflows/quality/gherkin-implementation-review.md); affected runtime targets must then pass. — Every
  material feature, adapter, exemption, or compliance-mechanism change.
- **Synthetic, isolated test data that cannot fall back to production** ([Test
  identities](test-identities.md)): **Runtime guard:** harnesses validate roots and identities before startup.
  **Required gate:** policy tests reject unsafe paths. **Required evidence:** Gherkin review checks isolation. Cleanup
  failure fails the run. — Every automated or manual test.
- **Accessible, usable rendered UI** ([E2E testing](end-to-end-testing.md)): **Required gate:** affected E2E. **Required
  evidence:** exact-origin inspection and the [exploratory/usability
  workflow](../workflows/quality/exploratory-usability-review.md) for UI plans. — Before completing UI work.
- **Synchronized specifications, architecture, and documentation** ([Specification
  maintenance](specification-maintenance.md), [architecture](architecture-specifications.md), [project
  READMEs](../conventions/project-readmes.md), and [docs](../workflows/quality/docs-propagation.md)): **Required
  evidence:** impact review and semantic reconciliation. **Required gate:** the pull-request document checks
  (`internal-links`, `mermaid`, `markdownlint`, `word-budget`, `directory-map`, `quality-gates`), and
  `behaviour-coverage` for specifications. **Push gate:** none (C6). — Every stated artifact scope.
- **Executable, provable formal plans** ([Plan lifecycle](../conventions/plan-lifecycle.md) and [plan quality
  gate](../workflows/quality/plan-quality-gate.md)): **Required evidence:** a requested gate's advisory verdict; never
  infer authorization. **Required gate:** none, because no validator checks plan structure, so plans are verified by
  rereading. No hook. — Required
  checkpoints.
- **Sufficient, consistent repository rules** ([Rules quality gate](../workflows/quality/rules-quality-gate.md) and
  [propagation](../workflows/quality/rules-propagation.md)): **Required evidence:** automatic propagation; requested
  audits are advisory. **Required gate:** the pull-request `quality-gates` and `word-budget` entries.
  **Push gate:** none (C6). — Every rule change.
- **Safe active-service behaviour and intended routed revision** ([Live-service
  continuity](live-service-continuity.md)): **Runtime guard:** unsafe qualification or health stops promotion.
  **Required evidence:** responsiveness, routed journey/revision, drain, and rollback proof. A commit or push is not
  enforcement. — Every active-service-affecting change.
- **Necessary, maintained, reproducibly locked dependencies** ([Dependency
  selection](dependency-selection.md)): **Required evidence:** recorded selection review plus affected gates. Ecosystem
  locks provide reproducibility; the repository currently has no universal automated vulnerability gate. — Every
  dependency addition or material change.

Project READMEs own resolved Nx commands and legitimate omissions. Nx projects, hooks, and scheduled CI implement this
map but do not replace its rules.
