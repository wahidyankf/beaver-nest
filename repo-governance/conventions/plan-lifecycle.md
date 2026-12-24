# Plan Lifecycle

What this repository adds to the [Project Plan Convention](project-plan.md). The identifier, status, required pages,
technical shape and its three-digit ordered companions, delivery contract, terminal verdicts, gate verdict entries, and
archival sequence are stated there once and are not restated here.

## Authorization

A Project Plan (PP) in the oseplatform wiki is created or changed only when the owner asks; Plan mode never authorizes
one. Below a PP, [two local tiers](project-plan/012-two-tiers-and-local-plans.md) need no such request, and an agent
does not suggest a PP instead. The one standing request is [Upstream Tool
Defects](../development/upstream-tool-defects.md): it covers a defect's wiki record and a blocking defect's [bug-fix
plan](project-plan/008-bug-fix-plan.md) at the tool's owner, including that plan's quality gate, execution, archival,
and release.

## Scope of a Plan

Plan documentation exists so a reader can understand why the plan exists, its intended outcome, the trade-offs behind
its design, and how delivery and proof will work. Each decision is written where it applies, with its reason.

Cross-repository work is planned here; each affected repository then executes its own change under its own rules. A plan
never edits another repository directly.

A PP has no word limit but excludes secrets and sensitive runtime data. Write for
juniors. Record File Impact as exact paths: `[E]` updated, `[N]` new, `[M]` moved, `[D]` deleted; discover unknowns.
Follow the applicable [migration](plan-migrations.md), [specification-change](plan-specification-changes.md) and
[UI-design](plan-ui-design.md) conventions.

PRD Gherkin accepts the plan, not `specs/`; the TRD selects contracts, and delivery proves operational, migration, and
rollout criteria.

## Active-Service Plans

The TRD and Delivery pages apply [continuity](../development/live-service-continuity.md) and the deployment workflow.
Bnest plans name Caddy, candidate and revision health, continuous exact-origin responsiveness with numeric p95 and
per-sample maximum acceptance criteria from preflight through drain, LiveView and WebSocket reconnect, drain and
cleanup, mixed-version safety, routed proof, and the responsiveness rollback trigger. Never stop the sole backend,
repoint Tailscale, require a refresh, or accept a 2xx status alone as responsiveness proof.

## Local Delivery Rules

A step that ships code expresses its [red-green-refactor cycle](../workflows/quality/red-green-refactor.md) as separate
RED, GREEN, and REFACTOR checkpoints, each naming the exact test path, command, and expected failure or pass. Never
combine the cycle into one checkbox or into prose.

Give recovery and rollback checkpoints an explicit trigger. Keep them dormant until triggered; otherwise record an
evidence-backed `Not triggered` disposition at reconciliation.

When execution may create, change, move, or delete a repository rule, the Delivery page includes a checkpoint that
applies the bounded [rules-propagation workflow](../workflows/quality/rules-propagation.md) to the resulting rule change
and records its terminal result; it may end `no-change`. When execution changes a documented C4 element, the Delivery
page includes a checkpoint that updates the exact affected canonical file and view with the final as-built model under
the [plan specification-change convention](plan-specification-changes.md).

Every phase closes on blocking Exit criteria: no step that depends on the phase starts until they pass.

Run the [plan quality gate](../workflows/quality/plan-quality-gate.md) before execution and after material changes, only
on explicit user direction or from planning, the caller its Entry lists; it never judges delivered work. Authorize
[execution](../workflows/plan/plan-execution.md) separately.

## Transitions and Specifications

A PP changes status in place and never moves. What must be reconciled before archival, and the order of the archival
transaction itself, are stated in [knowledge capture and
archival](project-plan/006-knowledge-capture-and-archival.md).

A PP may propose architecture and behaviour, but `specs/` remains as-built truth. Execution updates every affected
specification with the implementation under [specification maintenance](../development/specification-maintenance.md),
and the affected wiki Design Documents and collection System Landscape to match, per
[Project Pages](project-plan/010-project-pages.md).
