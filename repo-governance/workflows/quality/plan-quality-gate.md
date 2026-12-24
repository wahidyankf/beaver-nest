# Plan Quality Gate

This gate follows the [Quality Gate Contract](../../development/quality-gate-contract.md): a read-only checker, a frozen
ledger, one separate writer, at most three cycles, and an advisory verdict. This file states only what is specific to
plans. Every subject is a Project Plan (PP) in the oseplatform wiki, per the
[Project Plan Convention](../../conventions/project-plan.md). A local plan file has no gate.

## Entry

The gate starts only on an explicit request that names it, or from [Planning](../plan/plan-planning.md), after the
post-write gate.

Creating, editing, or executing a plan never starts it alone. Each run serves one named checkpoint: an optional
manual check before execution, or a check after a material change. Neither checkpoint is required by execution.

## Inputs

| Input        | Type    | Values                                                                | Default  |
| ------------ | ------- | --------------------------------------------------------------------- | -------- |
| `subject`    | string  | One PP id, decision gates complete, or a Bug-Fix Plan, which has none | required |
| `mode`       | enum    | `lax`, `normal`, `strict`, `all`                                      | `normal` |
| `max-cycles` | integer | 1, 2, or 3                                                            | 3        |

Any other `max-cycles` value, or a missing subject, refuses to start.

## Deterministic Boundary

The checker reports none of these properties. The entry and exit checks run their owners instead.

| Property                   | Owned by                  | This repository runs                      |
| -------------------------- | ------------------------- | ----------------------------------------- |
| Markdown formatting        | the formatter             | `oxfmt --check`                           |
| Internal links and anchors | the link validator        | `rhino md internal-link validate`         |
| Word budgets               | the word-budget validator | `rhino governance word-budget validate`   |
| Directory maps             | the map validator         | `rhino governance directory-map validate` |
| Mermaid diagrams           | the diagram validator     | `rhino md mermaid validate`               |

These tools read repository files; a PP lives in the wiki, so they cover only the repository changes made beside it. No
tool validates a PP's structure, so `plan-checker` owns that audit in every cycle.

## Cycle

Each cycle is one full audit by `plan-checker`, loading the `plan-validating-quality` skill, and one repair by [Plan
Propagation](plan-propagation.md), run by `plan-fixer`, per [Sequence and
Termination](../../development/quality-gate-contract/002-sequence-and-termination.md). Revisions, the baseline, and
`input-changed` follow [Revisions and Verdicts](../../conventions/project-plan/011-revisions-and-verdicts.md). The audit
reads the recorded revisions and asks whether:

1. the acceptance criteria are testable, and are the right ones for the stated outcome;
2. the Delivery page is executable by someone who was not present, in dependency order, with entry, invariant, and exit
   criteria on each phase and step, and an execution graph that matches the `Depends on` lines, per
   [Project Plans](../../conventions/project-plan.md);
3. the technical shape matches the work, and each page answers its own question;
4. for a bug-fix plan, the root cause carries checkable evidence and the solution cites references;
5. every decision the plan relies on is recorded, so an executor invents no policy; and
6. the PP has the required status line, pages, numbered supporting pages, few checkpoints per step with deterministic
   proofs that agents can pass, and no executor labels or decision log, per the Project Plan Convention.

The checker raises only essential findings: required structure, executability, correctness, or decision completeness;
wording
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
| `FAIL`               | gives each open blocking row an owner, as the contract lists, continues             |
| `BLOCKED`            | records the cause (tooling, input-changed, or unavailable), then acts as for `FAIL` |

No verdict stops the caller, and none authorizes execution, a commit, or a push. A
[Bug-Fix Plan](../../conventions/project-plan/008-bug-fix-plan.md) executes only on `PASS` or `PASS_WITH_FINDINGS`, per
[Upstream Tool Defects](../../development/upstream-tool-defects.md). The verdict is recorded on the PP's
main page, as a [gate verdict entry](../../conventions/project-plan/011-revisions-and-verdicts.md#gate-verdict-entry),
with evidence such as `2 cycles, 3 LOW open`.

## Ledger

`local-tmp/quality/plan/<pp-id>__<YYYYMMDDTHHMMZ>.md`, with the columns and closing verdict block in
[the contract](../../development/quality-gate-contract/003-verdicts-ledger-and-relations.md#ledger). It is never
committed; only the verdict reaches the PP's main page.

## Example Usage

```text
Run plan-quality-gate on OSEP-GEN-PP-2026-0007 with mode normal.
```

## Related Workflows

- [Planning](../plan/plan-planning.md) authors the draft this gate judges.
- [Execution Check](../plan/plan-execution-check.md) judges finished execution, not a draft.
