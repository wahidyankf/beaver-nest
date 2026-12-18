# Revisions and Ledger

This module is the one definition of how a Technical Plan (TP)'s revision numbers are used and how a verdict is
recorded. Workflows, agents, and skills link here and do not restate it.

## Two Ledgers

- The **working ledger** is a writer's uncommitted record under `local-tmp/`: the gate's row-by-row ledger per the
  [Quality Gate Contract](../../development/quality-gate-contract.md), or the run ledger of
  [Plan Execution](../../workflows/plan/plan-execution.md). It holds the writer's recorded revision.
- The **tracked ledger** is [docs/reference/technical-plan-ledger.md](../../../docs/reference/technical-plan-ledger.md):
  one row per gate verdict, landing through the [integration path](../integration-path.md) in the pull request of the
  work it judges or in one of its own.

## Recorded Revision

1. Every write to a TP goes through `./retriever` and returns the TP's new revision number. Each writer, such as
   `plan-fixer`, the execution orchestrator, or `plan-leg-executor`, records in its working ledger the revision that
   its own last write returned. That number is its recorded revision.
2. Before its next write, and at the start of every gate cycle or resumed run, the writer reads the TP again with
   `./retriever -o json outline documents get <id>` and compares the revision read with its recorded revision, or with
   the baseline before its first write.
   - **Equal:** nobody else edited. The writer continues and passes that number as `--last-revision <n>`, so the wiki
     refuses the write if the TP moves in between.
   - **Different:** someone else edited. A gate ends `BLOCKED` with cause `input-changed`. Execution asks the owner
     whether to continue on the edited TP, records the answer in its working ledger, and takes the read revision as its
     recorded revision.

## Baseline

- **Gate:** the first cycle starts from the revision the caller froze before the first audit. Each audit reads the text
  of the recorded revision.
- **Execution:** the Revision of the TP's latest tracked-ledger row when one exists. Without a row, the revision read at
  the first Start, recorded in the working ledger without asking the owner.
- **Resume**, including after the `In progress` to `Ready` edge: the revision recorded in the working ledger.

## One Writer at a Time

Writes to one TP are serial: one writer holds the TP at a time. The orchestrator puts its recorded revision in each
leg's brief, the leg reports the revision of its last write, and the orchestrator records that number. Legs that run in
parallel queue their TP writes through the orchestrator. This rule detects edits by someone else; it does not make
concurrent writes to one TP safe.

## Tracked-Ledger Row

Each gate verdict becomes one row: the TP id, Revision, the gate, the verdict (`PASS`, `PASS_WITH_FINDINGS`, `FAIL`, or
`BLOCKED`), the evidence, the commit SHA of this repository the gate ran against, and the date. Revision is the revision
the gate left on the TP, copied from the gate's working ledger: the revision its last audit read, or the one its last
repair returned when a repair came after that audit. Such a repair was never audited, as when the run ends `FAIL` with
no progress or at the cycle cap, so the evidence then says `unaudited repair`. The revision is never read again when the
row is added to a pull request. A row names no wiki host or workspace address and holds no credential.
