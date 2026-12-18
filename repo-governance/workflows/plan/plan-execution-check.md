# Execution Check

## Entry

Every substantive item in the TP's Delivery section is terminal, and the TP is not yet at `Status: Done`. The check
reads the TP at one frozen revision, per the
[Revisions and Ledger](../../conventions/technical-plan/011-revisions-and-ledger.md).

## Sequence

The evaluation runs in this fixed order. The order matters: each step assumes the previous one held, and reordering
produces findings that contradict each other.

1. **Scope.** Did the executed work match the plan's stated scope — nothing quietly added, nothing quietly dropped?
2. **Requirements.** Is every acceptance criterion terminal, and does its evidence actually establish it?
3. **Checklist evidence.** Does every completed item carry a result, and does the result match what the repository now
   contains?
4. **Gates.** Did every declared gate run and return a terminal result, including the ones that returned findings?
5. **Cleanup.** Are the task-owned artifacts gone, and is their absence proven rather than assumed?
6. **Knowledge capture.** Is every entry of the TP's Learnings section resolved to a durable owner or discarded with a
   reason?
7. **Design Documents.** Do the project's Design Documents (the wiki pages `Context`, `Container`, and `Component`)
   and the affected `specs/apps/**/architecture.md` files describe the system as this TP's work left it, or does the
   Delivery section record that none needed a change, per
   [Project Pages](../../conventions/technical-plan/010-project-pages.md)?

Where a step asks for past proof that can no longer be produced, judge the recorded observation of current behaviour
that replaces it, per [Current Behaviour Over Past
Proof](../../conventions/technical-plan/005-evidence-and-quality.md#current-behaviour-over-past-proof).
A missing past record alone is not a finding.

## Exit

One terminal verdict is recorded as a row of the
[Technical Plan Ledger](../../../docs/reference/technical-plan-ledger.md). Archival, setting `Status: Done`, proceeds
only on a verdict that permits it.

## Archival Is Blocked, Not Warned

An unresolved acceptance criterion, an unproven cleanup, an unrouted learning, or a Design Document that does not match
the result blocks `Status: Done` outright.

This is stricter than it looks, and deliberately so. A TP at `Status: Done` reads as finished — that is the entire
signal the status carries. Marking an unfinished plan `Done` does not merely record something inaccurate; it destroys
the meaning of that status for every TP already carrying it.

The remedy is always the same: resolve the item, then re-run the check. There is no partial archival and no archival
with a note explaining what was left open.
