# Plan Quality Gate

This gate follows the [Quality Gate Contract](../../development/quality-gate-contract.md): a read-only checker, a frozen
ledger, one separate writer, at most three cycles, and an advisory verdict. This file states only what is specific to
plans. Every plan is a Technical Plan (TP) in the oseplatform wiki, per the
[Technical Plan Convention](../../conventions/technical-plan.md).

## Entry

The gate starts only on an explicit request that names it, or from [Planning](../plan/plan-planning.md), after the
post-write gate.

Creating, editing, or executing a plan never starts it alone. Each run serves one named checkpoint: an optional
manual check before execution, or a check after a material change. Neither checkpoint is required by execution.

## Inputs

| Input        | Type    | Values                              | Default  |
| ------------ | ------- | ----------------------------------- | -------- |
| `subject`    | string  | One TP id, with both decision gates | required |
| `mode`       | enum    | `lax`, `normal`, `strict`, `all`    | `normal` |
| `max-cycles` | integer | 1, 2, or 3                          | 3        |

Any other `max-cycles` value, or a missing subject, refuses to start.

## Deterministic Boundary

The checker reports none of these properties. The entry and exit checks run their owners instead.

| Property                   | Owned by                  | This repository runs                      |
| -------------------------- | ------------------------- | ----------------------------------------- |
| Markdown formatting        | the formatter             | `prettier --check`                        |
| Internal links and anchors | the link validator        | `rhino md internal-link validate`         |
| Word budgets               | the word-budget validator | `rhino governance word-budget validate`   |
| Directory maps             | the map validator         | `rhino governance directory-map validate` |
| Mermaid diagrams           | the diagram validator     | `rhino md mermaid validate`               |

These tools read repository files; a TP lives in the wiki, so they cover only the repository changes made beside it. No
tool validates a TP's structure, so its status line, parts, and labels are judgeable. A property no tool of its own owns
leaves the table and becomes judgeable.

## Cycle

Each cycle is one full audit by `plan-checker`, loading the `plan-validating-quality` skill, and one repair by
[Plan Propagation](plan-propagation.md), run by `plan-fixer`, per
[Sequence and Termination](../../development/quality-gate-contract/002-sequence-and-termination.md). At the start of
every cycle the caller reads the TP with `./retriever -o json outline documents get <id>` and records that cycle's
revision number in the working ledger, per [Frozen Revision](../../conventions/technical-plan.md#frozen-revision). The
fixer's own writes raise the revision and are expected; a change by anyone else ends the gate `BLOCKED` with cause
`input-changed`. The audit reads that cycle's frozen revision and asks whether:

1. the acceptance criteria are testable, and are the right ones for the stated outcome;
2. the Delivery section is executable by someone who was not present, in dependency order, per
   [Technical Plans](../../conventions/technical-plan.md);
3. the technical shape matches the work, and each of the six parts answers its own question;
4. for a bug-fix plan, the root cause carries checkable evidence and the solution cites references; and
5. every decision the plan relies on is recorded, so an executor invents no policy.

The checker raises only essential findings: executability, correctness, or decision completeness; wording
preference, style, and speculative cases without executability impact are never findings, per
[Minimal Sufficiency](../../principles/minimal-sufficiency.md). `plan-maker` authors plans; `plan-fixer` only repairs
ledger rows.

## Termination

The contract's [termination table](../../development/quality-gate-contract/002-sequence-and-termination.md#termination)
applies unchanged. This gate adds no row.

## Verdict

| Verdict              | The caller                                                                          |
| -------------------- | ----------------------------------------------------------------------------------- |
| `PASS`               | records the verdict and continues                                                   |
| `PASS_WITH_FINDINGS` | records the verdict and the open non-blocking rows, and continues                   |
| `FAIL`               | gives each open blocking row an owner (TP, plan item, or issue), continues          |
| `BLOCKED`            | records the cause (tooling, input-changed, or unavailable), then acts as for `FAIL` |

No verdict stops the caller, and none authorizes execution, a commit, or a push. The verdict is recorded as one row of
the [Technical Plan Ledger](../../../docs/reference/technical-plan-ledger.md): the TP id, the TP's revision when the
verdict is recorded (after the last repair, so also for `FAIL` with no progress), the gate, the verdict, its evidence
such as `2 cycles, 3 LOW open`, the commit SHA, and the date.

## Ledger

`local-tmp/quality/plan/<tp-id>__<YYYYMMDDTHHMMZ>.md`, with the columns and closing verdict block in
[the contract](../../development/quality-gate-contract/003-verdicts-ledger-and-relations.md#ledger). It is never
committed; only the verdict row reaches the tracked Technical Plan Ledger.

## Example Usage

```text
Run plan-quality-gate on TP-2026-0007 with mode normal.
```

## Related Workflows

- [Planning](../plan/plan-planning.md) authors the draft this gate judges.
- [Execution Check](../plan/plan-execution-check.md) judges finished execution, not a draft.
