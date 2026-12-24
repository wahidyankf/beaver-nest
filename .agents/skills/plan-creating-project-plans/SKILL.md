---
name: plan-creating-project-plans
description: >-
  Guides authoring the pages of a formal plan, a main page with four child pages, so each answers its own question and
  the checklist is genuinely executable.
when_to_use: >-
  Use when writing a formal plan, after its pre-write decision gate, where it has one, has resolved the material branches.
compatibility: Requires read access to every repository the plan will touch.
---

# Creating Project Plans

The structural rules — a main page with four child pages, one technical shape, ordered supporting pages — belong to the
Project Plan Convention. This is about writing ones worth executing. A bug-fix plan is one page whose sections take
these roles; the convention's [Bug-Fix Plan](../../../repo-governance/conventions/project-plan/008-bug-fix-plan.md)
module says what makes each useful.

A Project Plan (PP) is written only when the owner asks, in the oseplatform wiki, through `./retriever` per the
[operating-outline skill](../operating-outline/SKILL.md).

## Each Page Answers Its Own Question

Each page answers one question, and a page that answers another's is the commonest defect.

The rest of this section is in
[Each Page Answers Its Own Question](references/document-questions.md#each-page-answers-its-own-question); read
it in full before acting.

## Write the Delivery Page Last

It depends on everything else. Written first, it becomes a checklist for a plan that does not exist yet, and the rest of
the plan is then reverse-engineered to justify it.

## Order the Checklist by Dependency

Sequence in the file is not dependency. Give each step its `Depends on` line and draw the execution graph that
[Execution Graph and Recovery](../../../repo-governance/conventions/project-plan/009-dependency-graph-and-recovery.md)
defines, so independent steps can run concurrently. Name any other PP this one depends on in the Overview
[`Depends-on` line](../../../repo-governance/conventions/project-plan/001-required-documents.md#the-main-page), so
execution can check it first.

## Granularity Is the Hard Part

A checkpoint should be small enough that failing it is informative. "Implement the validator" fails as a unit; the
person resuming learns nothing about where it stopped. A step still has only a few, not one per command.

Two tests:

- **Independently verifiable.** Passing it leaves something observable — a file, an output, a passing check. If not,
  it is a thought rather than a checkpoint.
- **Self-contained proof.** If proving it requires passing a later checkpoint, the split is in the wrong place.

A delivery unit that changes what a README, documentation page, or specification describes also carries a [Docs
Propagation](../../../repo-governance/workflows/quality/docs-propagation.md) checkpoint, landing in the same commit as
the change. A PP whose work changes what its project's Design Documents or collection System Landscape describe carries
a Delivery checkpoint updating the affected pages and `specs/apps/` architecture files before `Status: Done`, per
[Project Pages](../../../repo-governance/conventions/project-plan/010-project-pages.md).

## Write for a Cold Executor

The reader is someone who was not present, has no memory of the discussion, and will not ask. Name paths in full, name
commands exactly, and state what the result should look like.

That reader is also, usually, you — later, having forgotten more than seems possible.

## Acceptance Criteria Must Be Falsifiable

Every criterion carries a stable identifier and states a condition that could fail. "The system is reliable" cannot
fail. "Restarting mid-write leaves no partial file" can.

Criteria that cannot fail are the ones that get marked complete without anyone checking, because there is nothing to
check.

Apply [Focused Runs and Regression Gates][focused-runs] when writing local Nx test commands and phase or PR verification
items.

[focused-runs]: ../../../repo-governance/development/test-driven-development.md#focused-runs-and-regression-gates
