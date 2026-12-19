---
name: plan-validating-quality
description: >-
  Guides judging whether a Technical Plan draft has its required structure, is complete, clear, and executable.
when_to_use: >-
  Use when auditing a plan draft before execution, or when extending the methodology a plan checker follows.
compatibility: Requires read access to the repositories the plan will touch.
---

# Validating Plan Quality

Check the status line, required parts, numbered technical companions, executor labels and deterministic checklist
proofs defined by the [Technical Plan Convention](../../../repo-governance/conventions/technical-plan.md) against
the TP at its frozen revision. Then judge whether the structurally valid plan is executable and correct.

## Executable by Someone Who Was Not There

The single most useful question about a draft: could a competent person who missed every conversation execute this?

Read `delivery.md` as that person. Where do you have to guess? Which path is named only by description? Which command is
implied rather than written? Each guess is a defect, and each one will be resolved differently by whoever hits it.

## Testable Acceptance Criteria

For each criterion, ask what it would look like if false. A criterion with no failing case cannot be verified, and it
will be marked complete because there is nothing to check.

Then ask the harder question: do the criteria together actually cover the goal in `brd.md`? A plan can have twelve
perfectly testable criteria and still not deliver what it was for.

## Each Document Answers Its Own Question

The common failure is a document that answers someone else's. A `brd.md` that describes the solution has skipped the
argument for doing it at all. A `prd.md` full of tasks has stopped stating outcomes. A technical shape that re-argues
whether the work is worthwhile is defending a decision that was already made.

Read each document alone. If it only makes sense alongside another, one of them is doing the other's job.

## Granularity

Items should be small enough that failing one is informative. Two symptoms of items that are too large: the item cannot
be verified without doing the next one, and finishing it would take longer than a session.

## Dependencies and Declared Parallelism

A `Depends-on` line, as [Parts of a TP](../../../repo-governance/conventions/technical-plan.md#parts-of-a-tp) defines
it, naming a plan that does not exist, or one already at `Status: Done` where a live plan was meant, is a finding naming
the declaration. A node set the Parallelization Model declares parallel while sharing a write — an output file, a
branch, or an ordering constraint — is `HIGH`: the declaration promises concurrency the resources forbid.

## What This Skill Deliberately Does Not Judge

Whether the work is worth doing. That was settled by the request and the pre-write gate, and reopening it inside
a quality gate makes the gate unbounded.

## Findings Must Be Actionable

Every finding names the document, the location, what is wrong, and what would resolve it. A finding the author cannot
act on except by guessing is worse than no finding, because it consumes a repair cycle.

Separate blocking from non-blocking honestly. Treating every finding as blocking teaches people to argue with findings
rather than fix them.

Apply [Focused Runs and Regression Gates][focused-runs] when checking local Nx selections, executed case evidence,
and phase or PR verification items.

[focused-runs]: ../../../repo-governance/development/test-driven-development.md#focused-runs-and-regression-gates
