# Conventions

Conventions define choices that keep the repository predictable. They cover naming, directory layout, documentation,
configuration, and version-control practices.

Conventions are subordinate to the repository [vision](../vision/README.md) and [principles](../principles/README.md),
and take precedence over [development standards](../development/README.md) and [workflows](../workflows/README.md). A
convention must change if it conflicts with either higher level; lower-level documents must change if they conflict with
a convention.

Development requirements belong in development standards; ordered procedures belong in workflows.

A convention should state:

- the rule and its scope;
- the reason for the choice;
- a concise example when useful;
- any explicit exception.

Prefer one canonical convention over repeating a rule.

## Directory Map

- [Bug reports](bug-reports.md) fix the recorded duplicate search and the fields a bug report or bug-fix plan's report
  carries.
- [Harness contract](coding-harness-contract.md) keeps rules, skills, custom agents, and required capabilities
  equivalent across supported harnesses.
- [Details](coding-harness-contract/README.md): coordination and machine-local adapters.
- [Command-line interface](command-line-interface.md) fixes the two-layer contract a command-line tool presents to its
  callers: one closed exit vocabulary, and a body that says what happened.
- [Command-line interface modules](command-line-interface/README.md) hold the ordered modules of that convention.
- [Commit authorization](commit-authorization.md) defines when commits and pushes may be performed.
- [Database audit columns](database-audit-columns.md) require creation, change, and deletion provenance on every new
  relational table.
- [Documentation architecture](documentation-architecture.md) organizes general non-rule documentation under `docs/`
  with Diátaxis.
- [GitHub polling](github-polling.md) limits repeated status requests to GitHub to avoid rate-limit pressure.
- [Directory maps](directory-maps.md) keep governance, documentation, and specification trees self-describing and
  navigable.
- [Integration path](integration-path.md) applies trunk-based development, routing every change through a `worktrees/`
  checkout and a pull request into `main`, the only persistent branch.
- [Last-resort questions](last-resort-questions.md) require exhausting safe ways to proceed before asking the user.
- [Language](language.md) guides English in artifacts and replies.
- [Local agent context](local-agent-context.md) keeps one machine's facts in an ignored file read through a listing.
- [Markdown links](markdown-links.md) keep internal links resolvable across repository-owned Markdown.
- [Markdown visualizations](markdown-visualizations.md) prefer useful Mermaid diagrams and require accessible color,
  contrast, and non-color cues.
- [Git safety](no-destructive-git-operations.md) requires approval outside task sync.
- [Task sync](no-destructive-git-operations/README.md) bounds owned delivery.
- [Plan lifecycle](plan-lifecycle.md) adds idea quadrants, active-service clauses, and local delivery rules to the
  plans convention.
- [Plan migrations](plan-migrations.md) preserves sources, maps compatibility, proves recovery.
- [Plan migration numbers](plan-migrations/README.md).
- [Plan specification changes](plan-specification-changes.md) makes behaviour, C4, test-binding, and file-impact work
  executable before implementation.
- [Plan UI design](plan-ui-design.md) requires lo-fi comparison and selected-direction hi-fi assets for UI-affecting
  formal plans.
- [Plan validator contract](plan-validator-contract.md) freezes what a plan-structure validator reads, the rule
  identifiers it emits, and the exits it returns.
- [Plan validator contract modules](plan-validator-contract/README.md) hold the ordered modules of that contract.
- [Plans](plans.md) defines the plan lifecycle, the six required documents, delivery, validation, evidence, and
  archival.
- [Plans modules](plans/README.md) hold the ordered modules that carry the complete plans rule.
- [PR review agent procedures](pr-review-agent-procedures/README.md) hold the procedure of the `pr-review-checker`
  agent.
- [Production data access](production-data-access.md) bars agents from connecting to production data.
- [Project READMEs](project-readmes.md) make every application and library independently understandable and operable.
- [Public repository data safety](public-repository-data-safety.md) prevents secrets and machine-local identifiers from
  entering public history.
- [Pull request body](pull-request-body.md) states what every description carries; rewrite it whenever a push
  moves the head.
- [Pull request boundaries](pull-request-boundaries.md) map one branch to one pull request to one independently
  shippable delivery unit, split at natural seams.
- [Pull request merge](pull-request-merge.md) states the five preconditions and the draft lifecycle every merge into
  `main` must satisfy.
- [Push-hook verification](push-hook-verification.md) requires root-cause repair and prevents unauthorized bypass of
  push-time safeguards.
- [Push-hook verification modules](push-hook-verification/README.md) — capacity-held hook exception.
- [Release authorization](release-authorization.md) defines when a production release may run and what one authorization
  for a revision covers.
- [Rule definition](rules.md) defines what a repository rule is and how its strength, scope, and authority are
  read.
- [Runtime flat-file data](runtime-flat-file-data.md) defines the private `data/` layout and safe persistence.
- [Structure](structure/README.md) holds the adopted stack-packs convention that places stack standards and skills.
- [SWE agent procedures](swe-agent-procedures/README.md) hold procedure sections moved out of four `swe-*` agents.
- [SWE delegation](swe-delegation.md) sends code and declarative configuration to the fitting `swe-*` agent, with
  exceptions.
- [Task tracking](task-tracking.md) requires granular task lists whose status stays synchronized with the work, an
  outside-plan progress file, and the delegated-agent concurrency cap.
- [Thematic commits](thematic-commits.md) keep each commit focused on one coherent purpose.
