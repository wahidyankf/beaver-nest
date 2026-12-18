# Plan Propagation

## Contract

This is the `plan` family's sole writer, under [Sole-Writer Propagation](../../development/sole-writer-propagation.md).

## Scope

The six parts of the one Technical Plan (TP) the gate froze, its child documents, and its attachments, per the
[Technical Plan Convention](../../conventions/technical-plan.md). Nothing outside the TP: not the code the plan
describes, nor another TP.

## Executor

`plan-fixer`, loading the `plan-creating-project-plans` skill, and the `plan-writing-gherkin-criteria` skill when a row
concerns acceptance criteria. `plan-maker` authors plans; `plan-fixer` only repairs ledger rows.

## Row Verification

A row closes when rereading the plan answers the row's question, such as a criterion now testable or a delivery item now
executable in dependency order, and every repair reached the TP through `./retriever` with `--last-revision` accepted.
Each ledger row ends `resolved`, `not-resolved`, `not-applicable`, or `needs-decision`, with evidence.

## Family Rules

### Entry

The [Plan Quality Gate](plan-quality-gate.md) hands over a frozen ledger, or an explicit request names its rows.

- `plan` (`string`, required): the TP id and the revision number the ledger was frozen against.
- `findings` (`file`, required): the frozen ledger.

### Sequence

1. **Confirm the plan is the one audited.** A TP whose revision moved since the ledger froze, by a change other than
   this gate's own repairs, ends the run `input-changed`, with nothing edited.
2. **Repair within the plan's own decisions.** Rewrite an untestable criterion as a testable one, reorder or split a
   delivery item, or copy a decision the plan already records into the part that needs it. A repair never changes
   the plan's stated outcome, scope, or acceptance. Each repair goes through `./retriever`. Each write raises the
   revision, so read the TP again just before every write and pass that revision as `--last-revision`; the wiki then
   refuses a write over a TP someone else moved.
3. **Leave policy to the owner.** A row whose repair needs a decision the plan does not record, such as a new scope
   boundary, a choice between designs, or a missing root cause, is `needs-decision`. The owner settles it through the
   `grill-me` skill after the verdict, never inside a cycle.
4. **Verify each row** as Row Verification states.

### Exit

Outputs: `status` (`enum`: `no-change`, `landed`, `partial`, `input-changed`) and the ledger, each row with its status
and evidence. Partial outcome: some rows resolved, others `needs-decision` or `not-resolved`, each named. The repairs
are already in the TP; nothing is left to commit. A rerun on unchanged inputs changes nothing.

## Example Usage

```text
Run plan-propagation on TP-2026-0007 with the ledger the plan quality gate froze.
```

## Related Workflows

- [Plan Quality Gate](plan-quality-gate.md) judges the plan and hands its blocking rows here.
- [Planning](../plan/plan-planning.md) authors the plan this workflow repairs.
