# Execution Check

## Entry

Every substantive checkpoint on the Delivery page is terminal, and the PP is not yet at `Status: Done`. A local plan
file has no execution check. The check reads the PP at one frozen revision, per [Revisions and
Verdicts](../../conventions/project-plan/011-revisions-and-verdicts.md).

## Sequence

The evaluation runs in this fixed order. The order matters: each step assumes the previous one held, and reordering
produces findings that contradict each other.

1. **Scope.** Did the executed work match the plan's stated scope — nothing quietly added, nothing quietly dropped?
2. **Requirements.** Is every acceptance criterion terminal, and does its evidence actually establish it?
3. **Checklist evidence.** Does every passed checkpoint carry a result, and does the result match what the repository
   now contains?
4. **Gates.** Did every declared gate run and return a terminal result, including the ones that returned findings?
5. **Cleanup.** Are the task-owned artifacts gone, and is their absence proven rather than assumed? The plan's worktree
   and branches go after the first pass, and a closing pass confirms their removal, per
   [Completion and Archival](plan-execution-completion-and-archival.md).
6. **Knowledge capture.** Is every Learnings entry resolved to a durable owner or discarded with a reason?
7. **Design Documents.** Do the affected Design Documents, including Deployment, the collection's System Landscape,
   and `specs/apps/**/architecture.md` files describe the system as this PP's work left it, or does the
   Delivery page record that none needed a change, per
   [Project Pages](../../conventions/project-plan/010-project-pages.md)?

Where a step asks for past proof that can no longer be produced, judge the recorded observation of current behaviour
that replaces it, per [Current Behaviour Over Past
Proof](../../conventions/project-plan/005-evidence-and-quality.md#current-behaviour-over-past-proof).
A missing past record alone is not a finding.

## Exit

One terminal verdict is recorded on the PP's main page. Archival, setting `Status: Done`, proceeds only on a verdict
that permits it:

- `PASS` permits it;
- `PASS_WITH_FINDINGS` permits it only when no open finding is one that
  [blocks archival](#archival-is-blocked-not-warned), and each open finding is recorded with an owner; and
- `FAIL` and `BLOCKED` never permit it, unlike the advisory verdicts of a quality gate.

## Archival Is Blocked, Not Warned

An unresolved acceptance criterion, an unproven cleanup, an unrouted learning, or a Design Document that does not match
the result blocks `Status: Done` outright.

This is stricter than it looks, and deliberately so. A PP at `Status: Done` reads as finished — that is the entire
signal the status carries. Marking an unfinished plan `Done` does not merely record something inaccurate; it destroys
the meaning of that status for every PP already carrying it.

The remedy is always the same: resolve the checkpoint, then re-run the check. There is no partial archival and no
archival with a note explaining what was left open.
