# Executor Authority

An agent does every checkpoint by default. A plan carries no executor labels. It names its safety steps instead of
asking for approval, and the executor stops for the user only in the cases below, which
[Plan Execution](../../workflows/plan/plan-execution.md#stop-and-resume) applies.

## The Closed Exception Set

| Case                                       | Why it cannot be delegated                            |
| ------------------------------------------ | ----------------------------------------------------- |
| a safety step the plan names cannot be met | the agent cannot make that step safe                  |
| a check fails and its rollback fails too   | the earlier state cannot be restored                  |
| the executor lacks access                  | a password, one-time code, or machine is out of reach |
| a repository's own rule requires the user  | the repository, not the plan, sets the decision       |

The set is closed. A fifth case is not a new exception; it is one of these four, or it is not a stop.

The set covers stops inside a started run. A run that cannot start, for an unmet `Depends-on` plan or an unclean tree,
ends and names the cause. Planning's decision gates come before a run. A stop that another repository rule requires is
the last case, such as asking whether to continue on an edited PP, under
[Revisions and Verdicts](../../conventions/project-plan/011-revisions-and-verdicts.md), or an irreversible choice the
plan does not settle, under [Last-Resort Questions](../../conventions/last-resort-questions.md).

The last case keeps every step a repository rule reserves, such as
[secret steps](../../conventions/public-repository-data-safety.md#agent-secret-access),
[production data](../../conventions/production-data-access.md), and
[commit and push authorization](../../conventions/commit-authorization.md). A plan never loosens a security convention,
the [leak review](../../workflows/quality/pr-leak-review.md), a waiting period, or branch protection to avoid a stop.

## Significance Is Not a Reason

A change being consequential, irreversible, expensive, or public-facing does **not** transfer it to a human. If it falls
within granted authority and inside the repository's safety boundaries, the agent does it.

This is the rule most often violated, and it is violated with good intentions. Marking the important checkpoints for a
human feels careful. What it actually does is convert a plan into a request for supervision, and supervision is not a
verification. A human who ticks a checkpoint because it looked right has added a signature, not evidence.

What consequence genuinely calls for is stronger:

- **evidence** proportionate to the stakes, recorded rather than asserted;
- **reversibility**, a stated rollback thought through before the checkpoint runs; and
- **authorization**, granted once, explicitly, and recorded, rather than requested again at each step.

A checkpoint that has those is safe to execute. One that lacks them is not made safe by a human label; its reasoning
moves out of the plan and into somebody's memory.

## Safety Steps Replace Approval

The plan writes these into its steps:

- **Archive before delete:** save or tag the object, delete it, and record why.
- **Save, apply, read back, restore on failure:** for settings and protection rules.
- **Check mode, backup, and rollback:** for hosts and deployments.
- **An independent reviewer agent:** where a review is needed.

## Uncertainty Becomes a Bounded Checkpoint

Where the outcome is genuinely uncertain, the checkpoint does not wait for a person. It names a bounded attempt with a
predeclared fallback: what is attempted, how many attempts, and what happens at the ceiling.

The fallback is decided when the plan is written. Deciding it at the ceiling means deciding it under exactly the
conditions that produce bad decisions: partial information, sunk effort, and pressure to continue.
