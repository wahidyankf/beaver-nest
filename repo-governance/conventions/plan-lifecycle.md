# Plan Lifecycle

What this repository adds to the [Technical Plan Convention](technical-plan.md). The identifier, status, required
parts, technical shape and its three-digit ordered companions, delivery contract, terminal verdicts, ledger, and
archival sequence are stated there once and are not restated here.

## Authorization

Creating or changing a Technical Plan (TP) in the oseplatform wiki requires an explicit user request; Plan mode never
authorizes one. The one standing request is [Upstream Tool Defects](../development/upstream-tool-defects.md): it covers
a defect's `Ready` TP and a blocking defect's [bug-fix plan](technical-plan/008-bug-fix-plan.md) at the tool's owner,
including that plan's quality gate, execution, archival, and release.

## Scope of a Plan

Plan documentation exists so a reader can understand why the plan exists, its intended outcome, the options and
trade-offs considered, the selected decision, and how delivery and proof will work.

Cross-repository work is planned here; each affected repository then executes its own change under its own rules. A plan
never edits another repository directly.

A TP has no word limit but excludes secrets and sensitive runtime data. Write for
juniors. Record File Impact as exact paths: `[E]` updated, `[N]` new, `[M]` moved, `[D]` deleted; discover unknowns.
Follow the applicable [migration](plan-migrations.md), [specification-change](plan-specification-changes.md) and
[UI-design](plan-ui-design.md) conventions.

PRD Gherkin accepts the plan, not `specs/`; technical documents select contracts, and delivery proves operational,
migration, and rollout criteria.

## Active-Service Plans

The technical document set and `delivery.md` apply [continuity](../development/live-service-continuity.md) and the
deployment workflow. Bnest plans name Caddy, candidate and revision health, continuous exact-origin responsiveness with
numeric p95 and per-sample maximum acceptance criteria from preflight through drain, LiveView and WebSocket reconnect,
drain and cleanup, mixed-version safety, routed proof, and the responsiveness rollback trigger. Never stop the sole
backend, repoint Tailscale, require a refresh, or accept a 2xx status alone as responsiveness proof.

## Local Delivery Rules

A checklist item that ships code expresses its [red-green-refactor cycle](../workflows/quality/red-green-refactor.md) as
separate RED, GREEN, and REFACTOR checkboxes, each naming the exact test path, command, and expected failure or pass.
Never combine the cycle into one checkbox or into prose.

Give recovery and rollback checkboxes an explicit trigger. Keep them dormant until triggered; otherwise record an
evidence-backed `Not triggered` disposition at reconciliation.

When execution may create, change, move, or delete a repository rule, `delivery.md` includes an `[AI]` task that applies
the bounded [rules-propagation workflow](../workflows/quality/rules-propagation.md) to the resulting rule change and
records its terminal result; it may end `no-change`. When execution changes a documented C4 element, `delivery.md`
includes an `[AI]` task that updates the exact affected canonical file and view with the final as-built model under the
[plan specification-change convention](plan-specification-changes.md).

End every phase with a blocking checkpoint.

Run the [plan quality gate](../workflows/quality/plan-quality-gate.md) before execution and after material changes, only
on explicit user direction or from planning, the caller its Entry lists; it never judges delivered work. Authorize
[execution](../workflows/plan/plan-execution.md) separately.

## Transitions and Specifications

A TP changes status in place and never moves. What must be reconciled before archival, and the order of the archival
transaction itself, are stated in [knowledge capture and
archival](technical-plan/006-knowledge-capture-and-archival.md).

A TP may propose architecture and behaviour, but `specs/` remains as-built truth. Execution updates every affected
specification with the implementation under [specification maintenance](../development/specification-maintenance.md),
and the affected wiki Design Documents and collection System Landscape to match, per
[Project Pages](technical-plan/010-project-pages.md).
