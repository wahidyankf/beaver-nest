# Revisions and Ledger

This module is the one definition of how a Technical Plan (TP)'s revision numbers are used and how a verdict is
recorded. Workflows, agents, and skills link here and do not restate it.

## Two Ledgers

- The **working ledger** is a writer's uncommitted record under `local-tmp/`: the gate's row-by-row ledger per the
  [Quality Gate Contract](../../development/quality-gate-contract.md), or the run ledger of
  [Plan Execution](../../workflows/plan/plan-execution.md). It holds the writer's recorded revision.
- The **tracked ledger** is [docs/reference/technical-plan-ledger.md](../../../docs/reference/technical-plan-ledger.md):
  one row per gate verdict, landing through the [integration path](../integration-path.md) in the pull request of the
  work it judges or in one of its own. The plan-maker records the planning gate's verdict, the caller records a manual
  gate verdict, and the execution orchestrator records the Execution Check verdict. When no implementation pull
  request carries it, the recorder prepares a ledger-only change. Commit and push it only under
  [commit authorization](../commit-authorization.md); the integration path governs landing.

## Recorded Revision

1. Every write to a TP goes through `./retriever` and returns the TP's new revision number. Each writer, `plan-fixer` in
   a gate and the orchestrator or the one active `plan-leg-executor` in execution, records the revision that its own
   last write returned. That number is its recorded revision.
2. Before each write, and at the start of every gate cycle or resumed run, the writer reads the TP again with
   `./retriever -o json outline documents get <id>` and compares the revision read with its recorded revision, which is
   its baseline before its first write.
   - **Equal:** nobody else edited. The writer continues and passes that number as `--last-revision <n>`, so the wiki
     refuses the write if the TP moves in between.
   - **Different:** someone else edited. A gate ends `BLOCKED` with cause `input-changed`. A leg stops with the blocker
     `tp-revision-changed` and puts its hand-off in its stop report, since a TP write would be refused. The
     orchestrator asks the owner whether to continue on the edited TP, records the answer in its working ledger, and
     takes the read revision as its recorded revision.

## Baseline

- **Gate:** the first cycle starts from the revision the caller froze before the first audit. Each audit reads the text
  of the recorded revision.
- **Execution:** the Revision of the TP's latest tracked-ledger row when one exists. Without a row, the revision read at
  the first Start, recorded in the working ledger without asking the owner.
- **Leg:** the orchestrator's recorded revision, given in the leg's brief.
- **Execution Check:** the revision the caller froze at the start of the check.
- **Resume**, including after the `In progress` to `Ready` edge: the revision recorded in the working ledger. Without a
  working ledger, as in a new session or worktree, the orchestrator asks the owner once whether to continue on the
  revision read now, and records the answer and that revision. After a leg ended without a stop report, the orchestrator
  takes the TP as it stands and its revision as recorded; at most the leg's item in flight is lost.

## One Leg at a Time

Legs of one TP run one at a time: work on other TPs or repositories may overlap, but two legs that write the same TP are
never active together. Each leg writes the TP itself, item by item, and reports the revision of its last write in its
stop report; the orchestrator records that revision.

## Tracked-Ledger Row

Each gate verdict becomes one row: the TP id, Revision, the gate, the verdict (`PASS`, `PASS_WITH_FINDINGS`, `FAIL`, or
`BLOCKED`), the evidence, the commit SHA of this repository the gate ran against, and the date. Revision is the revision
the gate left on the TP, copied from the gate's working ledger: the revision its last audit read, or the one its last
repair returned when a repair came after that audit. Such a repair was never audited, as when the run ends `FAIL` with
no progress or at the cycle cap, so the evidence then says `unaudited repair`. The revision is never read again when the
row is added to a pull request. A row names no wiki host or workspace address and holds no credential.
