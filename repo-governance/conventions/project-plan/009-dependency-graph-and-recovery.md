# Execution Graph and Recovery

## Sequence Is Not Dependency

A checklist is written in some order, and only part of that order is load-bearing. The Delivery page therefore expresses
its steps as a dependency graph: each step's `Depends on` line names what blocks it, independent steps may run
concurrently, and dependent steps run in sequence. Left implicit, dependency gets inferred from list position, and the
executor serializes work that never needed to wait, or runs concurrently work that did.

## The Execution Graph

Every Delivery page carries, before its first phase, one vertical Mermaid diagram (`flowchart TD`) of every step,
generated from the `Depends on` lines. Each box shows the step id, a short plain-words summary, and its repository when
the plan spans several, with long labels split per
[Markdown visualizations](../markdown-visualizations.md#mermaid-accessibility). Beside it the page states:

- the reason for each serial edge: a step reads what another writes, not merely that it is listed later;
- the degree of parallelism, default `3`, which whoever starts an execution may raise or lower; and
- cleanup as the terminal node, depending on every delivery step, so cleanup never removes a working copy, branch, or
  artifact that an in-flight step still needs. Cleanup completes, and is recorded, before archival, per
  [Dev Artifact Clean-Up](../../workflows/maintenance/dev-artifact-clean-up.md).

The degree of parallelism never overrides one writer per repository, the one-worktree cap of the
[integration path](../integration-path.md), the delegated-agent cap of [Task Tracking](../task-tracking.md), or HIPPO
admission.

Two steps are independent only when neither reads what the other writes. A shared output file, branch, or ordering
constraint makes them dependent, however separable they look.

Where a plan coordinates several repositories, the graph carries sequencing and dependency order only;
[Delivery Seams and Ownership](../../development/planning-capabilities/005-delivery-seams-and-ownership.md) fixes what
never crosses that boundary.

## A Reference Belongs to the Unit That Makes It Resolvable

A cross-reference is a read: a link to a document, a configuration key naming a surface, an adapter naming a driver.
Written in an earlier delivery unit than its target, it creates a backwards edge that no merge conflict reveals. It
surfaces instead as a failing gate on a change that is internally correct, because a validator reads the declaration
literally and finds its target absent.

Name the target in prose now, and add the reference in the unit that creates the target. Never add an exemption to let
an early reference pass.

## Conditional Recovery

A recovery or rollback checkpoint runs only if something goes wrong, so it cannot be resolved like an ordinary one. Each
one names:

| Element        | Holds                                           |
| -------------- | ----------------------------------------------- |
| trigger        | the observable condition that activates it      |
| decision owner | who judges that the trigger has fired           |
| procedure      | the exact steps, written before they are needed |
| proof          | what shows the recovery restored a known state  |

Naming a decision owner adds no stop for a person; only
[Executor Authority](../../development/planning-capabilities/004-executor-authority.md) does.

It stays dormant until its trigger fires. At reconciliation it closes with one terminal disposition: executed, with its
proof; or `Not triggered`, with the evidence that the trigger stayed false.

```markdown
- [ ] Roll back the importer release. Trigger: error rate above the declared ceiling for ten minutes; decision owner:
      the run's executor; procedure: `<rollback-procedure-path>`; proof: the previous version serving traffic.
  > Not triggered, YYYY-MM-DD: the error rate stayed below the ceiling for the whole observation window;
  > `<metrics-evidence-path>`.
```

The disposition closes the checkpoint, not the checkbox. A checkpoint with no disposition is ambiguous: skipped,
forgotten, and never needed look identical. A bare tick is worse, because it claims a recovery ran when it did not.

Whether a reference resolves depends on the main line when its unit lands, so no plan-time check can decide it, and
dependency order stays a review question.
