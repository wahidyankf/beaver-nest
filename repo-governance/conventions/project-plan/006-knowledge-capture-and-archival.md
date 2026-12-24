# Knowledge Capture and Archival

## Learnings Is Transient

The Learnings section of the main page is a holding area, not a destination. It exists so that a discovery made
mid-execution has somewhere to go immediately, without stopping to decide where it belongs.

Deciding where it belongs is deferred, not skipped. Before a plan is archived, every entry is resolved: promoted to a
durable owner, or discarded with a reason. "Interesting, keep it here" is not a resolution — it archives the entry into
a document nobody will open again.

## Durable Owners

An entry is promoted to exactly one owner:

| Owner                   | Fits when the learning is                                   |
| ----------------------- | ----------------------------------------------------------- |
| governance              | a rule that should now bind future work                     |
| specification           | a behaviour that should be stated where behaviour is stated |
| test                    | a case that should fail if the thing regresses              |
| code comment            | context a future reader needs at that exact line            |
| permanent documentation | something a user or operator needs to know                  |
| follow-up work          | work worth considering but out of this plan's scope         |

One owner, not several. An entry copied into three places creates three things that can drift, and no rule for which is
authoritative when they do.

A discard is also a resolution, and it carries its reason. "Specific to this plan", "already covered by an existing
rule", "turned out to be wrong" are all legitimate. A silent deletion is not, because the next person to discover the
same thing has no way to learn it was already considered.

## Follow-Ups

A learning that describes work rather than knowledge is follow-up work. It is named in the closing report to the owner,
deduplicated against existing PPs, with a
[local plan file](012-two-tiers-and-local-plans.md) when another session may take it up. It becomes a PP only when the
owner asks. It does not become an unowned item at the end of the plan, and it does not extend the plan's own scope after
execution has finished. A defect in a consumed tool goes to the tool's owner instead, per
[Upstream Tool Defects](../../development/upstream-tool-defects.md).

## Execution Review Precedes Archival

Before a plan is archived, its execution is reviewed against its substantive phases in a fixed order, and the review
records a terminal verdict. Archival is not permitted while any acceptance criterion or delivery unit is unresolved: a
filed plan reads as a finished one, and filing an unfinished plan destroys that signal.

Substantive completion and archival stay separate. A plan can be finished and not yet filed; the reverse must not be
possible.

## Resolution Is Not a Tick

An item is resolved when its outcome is recorded, not when its box is ticked. A plan already depends on this: a
recovery trigger that never fired stays unticked under a dated `Not triggered` disposition, and that is a
resolution.

Three dispositions resolve an item or an acceptance criterion: **met**, ticked, with its evidence; **not
applicable**, because the condition it depends on never arose; and **accepted as permanently unmet**.

## Accepting a Permanently Unmet Item

For the plan that is substantively finished and whose only gap is evidence that no longer exists to be taken: a
slot promoted and retired cannot be sampled again. Available only when all of these hold:

1. the evidence is unobtainable rather than unobtained, current behaviour cannot
   [establish it](005-evidence-and-quality.md#current-behaviour-over-past-proof), and the disposition says why — running
   out of time is an unfinished plan, not this;
2. the plan's authority accepts it, as a dated decision naming what was put to them and what they chose; an
   executor never accepts away its own missing evidence, and asserting that the authority agreed is not a
   record of it;
3. the requirement keeps its wording, so the gap stays legible instead of fitted to what survived;
4. the box stays unticked, because a tick means met; and
5. the execution review runs again and confirms each acceptance in its verdict.

An accepted item is resolved and no longer blocks archival. The archived plan still shows the gap; what it no
longer shows is unfinished work.

## The Archival Sequence

Archival is one transaction, in this order:

1. confirm the recorded execution verdict permits it;
2. confirm the affected Design Documents, collection System Landscape, and `specs/` architecture files match the
   result, per [Project Pages](010-project-pages.md);
3. set the PP's status line to `Status: Done`; and
4. correct every live statement that still describes the plan as active.

Nothing moves. A repository file names a PP by its id, so archival breaks no link.
