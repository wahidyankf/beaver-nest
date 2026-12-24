# Two Tiers and Local Plans

[Back to Project Plan Convention](../project-plan.md)

Below a Project Plan there are two local tiers.

1. **Harness plan mode** for work that finishes in one session. It needs no file and no record.
2. **A local plan file**, `local-tmp/plan-<slug>.md`, when another session may resume the work. It is one file, ignored
   by Git.

A Project Plan is created only when the owner asks, and an agent does not suggest one: work the owner did not ask as a
PP runs on a local tier, however large. The one standing request stays [Upstream Tool
Defects](../../development/upstream-tool-defects.md), which covers a blocking defect's bug-fix plan only, per the
[plan lifecycle](../plan-lifecycle.md#authorization).
There is no lighter wiki plan, and no repository folder named `plans`.

## The Local Plan File

It holds six sections, in this order:

- **Goal**: the outcome and what it touches.
- **Entry criteria**: what must hold before the work starts.
- **Checkpoints**: the milestones to pass, in order, each with its proof.
- **Invariants**: what must stay true throughout.
- **Exit criteria**: the pass or fail checks that say the work is done.
- **Notes**: progress, surprises, and learnings, as they happen.

It has no id, no status line, no quality gate, and no execution check. The file is the run's progress record, so a
resumed run reads it and continues. [Plan Execution](../../workflows/plan/plan-execution.md) runs it: agents do every
checkpoint, the file names its safety steps, and the workflow's stop conditions apply. Every repository rule binds the
work as it binds a PP's.
