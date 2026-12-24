# Delivery Contract

The Delivery page is the executable part of a plan. Everything else describes intent; this is the part someone works
through.

## Phases, Waves, and Steps

- A **phase** reaches one outcome. It states **Entry criteria**, **Invariants**, and **Exit criteria**, each a tickable
  box.
- A **wave** only groups the steps of one phase that do not depend on each other. A wave carries no criteria.
- A **step** is one delivery unit, numbered `Phase.Wave.Step`, such as `2.1.3`. It names the steps it depends on in a
  `Depends on` line and the worktree it runs in, and states its own Entry criteria, Invariants, Exit criteria, and
  **Checkpoints**.

A step starts when its entry criteria hold, which include its `Depends on` steps being done. The execution graph and the
degree of parallelism follow [Execution Graph and Recovery](009-dependency-graph-and-recovery.md).

**Entry criteria** say what must hold before the work starts, **Invariants** what must stay true throughout, and **Exit
criteria** are the pass or fail checks that say it is done, naming the acceptance criteria they prove. Invariants common
to every step are written once, at the top of the Delivery page. A step is done when its checkpoints are ticked with
proof, its invariants hold, and its exit criteria pass; a phase, when its steps are done and its exit criteria pass.

## Checkpoints

A step has a few checkpoints, typically three to six: the milestones it must pass, in order. Each names what must be
true once passed, the paths it touches, and its proof. A checkpoint is not one box per command; the executor derives
those actions from the TRD. A safety ordering, such as backing up before a delete, stays a checkpoint or an invariant.

"Independently verifiable" is the test. A checkpoint that leaves nothing observable, no file, output, or passing check,
is a thought rather than a checkpoint.

## Deterministic and Executable

**Deterministic proof.** Every checkpoint's proof is a deterministic check: a command with its expected exit status or
output, or a file whose presence or content a command tests. "Holds on read", "looks right", and "satisfy review" are
not proofs.

**Execution-tier executable.** An agent at the `execution` tier can pass every checkpoint from the plan's own pages,
without consulting other context or making a policy choice.

## Agents Do Every Checkpoint

A plan carries no executor labels. Agents do every checkpoint, with safety steps instead of human approval, and stop
only as [Executor Authority](../../development/planning-capabilities/004-executor-authority.md) states. No plan loosens
a security convention, the [leak review](../../workflows/quality/pr-leak-review.md), a waiting period, or branch
protection to avoid a stop.

Where the outcome is genuinely uncertain, the checkpoint names a bounded attempt with a predeclared fallback: what is
tried, how many attempts, and what happens at the ceiling.

## Structure

Before its phases, the Delivery page declares the **execution checkout** (working copy and branch or worktree), the
**delivery units** (each with one owner, one testable outcome, and one rollback), **pause safety** (what is recorded so
work resumes without re-deriving it), and the execution graph.

Phases follow in dependency order. Substantive completion and archival are separate: archival checkpoints live in their
own section, after every substantive phase.

## Single Progress Surface

While a plan is executing, the Delivery page is the only written progress record. A live task list tracks in-session
state and vanishes with the session. The scratch directory carries what an execution needs and then discards, never a
copy of the checkpoints, their ticks, or the status.

## Cold-Executor Resumability

The test is whether an executor with no memory of the plan can open the Delivery page and know what to do next. So it
records results, not only ticks: each passed checkpoint carries what it produced, what it changed, and what surprised,
enough to audit it later without re-running it.

## Delivery Units Reach Review Together

Test-first cycles run batched per delivery unit: one RED and GREEN per unit, except small changes and single bug fixes.
Each unit lands in its own pull request at its boundary, shared only where no hard constraint separates them.
Unrelated failures in one RED run mean the unit is too large: split it.
