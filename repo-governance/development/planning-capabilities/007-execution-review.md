# Execution Review

Execution review runs once, after every substantive delivery checkpoint is terminal and before archival begins, with a
closing pass that confirms the worktree's removal. It is performed by
[`plan-execution-check`](../../workflows/plan/plan-execution-check.md).

## The Fixed Order

| #   | Step               | Asks                                                                                 |
| --- | ------------------ | ------------------------------------------------------------------------------------ |
| 1   | scope              | did the executed work match the stated scope, with nothing quietly added or dropped? |
| 2   | requirements       | is every acceptance criterion terminal, and does its evidence establish it?          |
| 3   | checklist evidence | does every passed checkpoint carry a result that matches the repository's state?     |
| 4   | gates              | did every declared gate run and return a terminal result?                            |
| 5   | cleanup            | are task-owned artifacts gone, and is their absence proven?                          |
| 6   | knowledge capture  | is every learning promoted to a durable owner or discarded with a reason?            |
| 7   | Design Documents   | do the required wiki pages and architecture specs reflect the result?                |

The order is fixed because each step assumes the previous one held. Checking evidence before checking scope produces
findings about work that should not have been done — technically correct, and useless. Checking cleanup before checking
gates can pass a repository that is tidy and unverified.

Reordering does not merely change the sequence of findings; it changes which findings are reachable at all.

## Terminal Verdict

The review records one terminal verdict. Archival proceeds only on a verdict that permits it.

An unresolved acceptance criterion, an unproven cleanup, an unrouted learning, or an affected Design Document or System
Landscape that does not match
the delivered system blocks archival. The remedy is to
resolve the checkpoint and re-run the review — never to archive with a note explaining what was left open.

## Why Review and Archival Are Separate Steps

Archival is mechanical: confirm the affected pages match, and set `Status: Done`. It is the
kind of step that gets done quickly and without much thought, which is exactly why the thinking has to happen before it
and be recorded as a verdict.

Merging the two would make the judgement a side effect of the status change. In practice that means the judgement is
skipped, and the plan is filed because filing was the task.
