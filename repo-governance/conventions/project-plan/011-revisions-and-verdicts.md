# Revisions and Verdicts

This module is the one definition of how the revision numbers of a Project Plan (PP) are used and how a gate verdict is
recorded. Workflows, agents, and skills link here and do not restate it.

## Records

- The **working ledger** is a writer's uncommitted record under `local-tmp/`: the gate's row-by-row ledger per the
  [Quality Gate Contract](../../development/quality-gate-contract.md), or the run ledger of
  [Plan Execution](../../workflows/plan/plan-execution.md). It holds the writer's recorded revision.
- A **gate verdict** is an entry on the PP's main page, one per gate run. The plan-maker records the planning gate's
  verdict, the caller a manual gate verdict, and the execution orchestrator the Execution Check verdict.

Each page of a PP has its own revision. Wherever this module says a PP's revision, it means the revision of each page
the writer touches.

## Recorded Revision

1. Every write to a PP page goes through `./retriever` and returns the page's new revision number. Each writer,
   `plan-fixer` in a gate and the orchestrator or the one active `plan-leg-executor` in execution, records the revision
   that its own last write returned. That number is its recorded revision.
2. Before each write, and at the start of every gate cycle or resumed run, the writer reads the page again with
   `./retriever -o json outline documents get <id>` and compares the revision read with its recorded revision, which is
   its baseline before its first write.
   - **Equal:** nobody else edited. The writer continues and passes that number as `--last-revision <n>`, so the wiki
     refuses the write if the page moves in between.
   - **Different:** someone else edited. A gate ends `BLOCKED` with cause `input-changed`. A leg stops with the blocker
     `pp-revision-changed` and puts its hand-off in its stop report, since a PP write would be refused. The
     orchestrator asks the owner whether to continue on the edited PP, records the answer in its working ledger, and
     takes the read revision as its recorded revision. This rule reserves that decision to the owner, a case
     [Executor Authority](../../development/planning-capabilities/004-executor-authority.md) lists.

## Baseline

- **Gate:** the first cycle starts from the revisions the caller froze before the first audit. Each audit reads the text
  of the recorded revision.
- **Execution:** the revisions in the PP's latest Plan Quality Gate verdict, never an Execution Check verdict. Without
  one, the revisions read at the first Start, recorded in the working ledger without asking the owner. Recording a
  verdict raises the main page's revision, so the main page's baseline is always the one read at the first Start.
- **Leg:** the orchestrator's recorded revision, given in the leg's brief.
- **Execution Check:** the revisions the caller froze at the start of the check.
- **Resume**, including after the `In progress` to `Ready` edge: the revision recorded in the working ledger. Without a
  working ledger, as in a new session or worktree, the orchestrator asks the owner once whether to continue on the
  revision read now, and records the answer and that revision. After a leg ended without a stop report, the orchestrator
  takes the PP as it stands and its revision as recorded; at most the leg's checkpoint in flight is lost.

A local plan file has no revision; the file is the record.

## One Leg at a Time

Legs of one PP run one at a time: work on other PPs or repositories may overlap, but two legs that write the same PP are
never active together. Each leg writes the PP itself, checkpoint by checkpoint, and reports the revision of its last
write in its stop report; the orchestrator records that revision.

## Gate Verdict Entry

Each entry holds the gate, the verdict (`PASS`, `PASS_WITH_FINDINGS`, `FAIL`, or `BLOCKED`), the evidence, the commit
SHA of this repository the gate ran against, the date, and the revision of each page, such as
`main 7, BRD 3, PRD 4, TRD 5, Delivery 6`. The revisions are copied from the gate's working ledger: what its last audit
read, or what its last repair returned when a repair came after that audit. Such a repair was never audited, as when the
run ends `FAIL` with no progress or at the cycle cap, so the evidence then says `unaudited repair`. The pages are never
read again to fill the entry. An entry holds no credential.
