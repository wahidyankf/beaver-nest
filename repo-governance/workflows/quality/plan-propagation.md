# Plan Propagation

## Contract

This is the `plan` family's sole writer, under [Sole-Writer Propagation](../../development/sole-writer-propagation.md).

## Scope

The pages of the one Project Plan (PP) the gate froze, its supporting pages, and its attachments, per the
[Project Plan Convention](../../conventions/project-plan.md). Nothing outside the PP: not the code the plan describes,
nor another PP.

## Executor

`plan-fixer`, loading the `plan-creating-project-plans` skill, and the `plan-writing-gherkin-criteria` skill when a row
concerns acceptance criteria. `plan-maker` authors plans; `plan-fixer` only repairs ledger rows.

## Row Verification

A row closes when rereading the plan answers the row's question, such as a criterion now testable or a delivery
checkpoint now executable in dependency order, and every repair reached the PP through `./retriever` with
`--last-revision` accepted. Each ledger row ends `resolved`, `not-resolved`, `not-applicable`, or `needs-decision`, with
evidence.

## Family Rules

### Entry

The [Plan Quality Gate](plan-quality-gate.md) hands over a frozen ledger, or an explicit request names its rows.

- `plan` (`string`, required): the PP id and the gate's recorded revisions.
- `findings` (`file`, required): the frozen ledger.

### Sequence

1. **Confirm the plan is the one audited,** by the revision check of [Revisions and
   Verdicts](../../conventions/project-plan/011-revisions-and-verdicts.md). An edit by someone else ends the run
   `input-changed`, with nothing edited.
2. **Repair within the plan's own decisions.** Rewrite an untestable criterion as a testable one, reorder or split a
   delivery checkpoint, or copy a decision the plan already records into the page that needs it. A repair never changes
   the plan's stated outcome, scope, or acceptance. Each repair goes through `./retriever`, with the revision check
   before it and the returned revision recorded, per [Revisions and
   Verdicts](../../conventions/project-plan/011-revisions-and-verdicts.md).
3. **Leave policy to the owner.** A row whose repair needs a decision the plan does not record, such as a new scope
   boundary, a choice between designs, or a missing root cause, is `needs-decision`. The owner settles it through the
   `grill-me` skill after the verdict, never inside a cycle.
4. **Verify each row** as Row Verification states.

### Exit

Outputs: `status` (`enum`: `no-change`, `landed`, `partial`, `input-changed`) and the ledger, each row with its status
and evidence. Partial outcome: some rows resolved, others `needs-decision` or `not-resolved`, each named. The repairs
are already in the PP; nothing is left to commit. A rerun on unchanged inputs changes nothing.

## Example Usage

```text
Run plan-propagation on OSEP-GEN-PP-2026-0007 with the ledger the plan quality gate froze.
```

## Related Workflows

- [Plan Quality Gate](plan-quality-gate.md) judges the plan and hands its blocking rows here.
- [Planning](../plan/plan-planning.md) authors the plan this workflow repairs.
