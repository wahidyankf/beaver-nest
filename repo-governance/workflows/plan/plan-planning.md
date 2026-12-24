# Planning

## Entry

The owner has asked for a Project Plan (PP), per the
[plan lifecycle](../../conventions/plan-lifecycle.md#authorization); Plan mode alone never authorizes one, and work the
owner did not ask as a PP runs on a [local tier](../../conventions/project-plan/012-two-tiers-and-local-plans.md). Every
PP is in the oseplatform wiki, per the [Project Plan Convention](../../conventions/project-plan.md).

## Sequence

1. **Inspect before asking.** Read the repository — its instructions, its current state, the surfaces the work touches —
   so the first gate presents real choices rather than questions the repository already answers.
2. **Run the pre-write gate.** Every material branch is resolved here, and **no plan page is written until it
   completes**. A plan written first and questioned afterwards has already committed to the answers. The gate also
   confirms the PP title, the collection, and the owning project, and asks whether each delivery unit changes what a
   document describes; one that does carries a [Docs Propagation](../quality/docs-propagation.md) checkpoint. A unit
   that changes what the project's Design Documents, its collection's System Landscape, or a
   `specs/apps/**/architecture.md` file describes carries a checkpoint that updates them, per [Project
   Pages](../../conventions/project-plan/010-project-pages.md).
3. **Author the main page and four child pages as one PP.** Main page, BRD, PRD, TRD, and Delivery, per
   [Required Documents](../../conventions/project-plan/001-required-documents.md). Create them in the owning project's
   `Project Plan` section through `./retriever`, per the `operating-outline` skill, numbered per
   [Number Allocation](../../conventions/project-plan.md#number-allocation), with `Status: Ready` as the main page's
   first line. Move the PP to its sorted position per
   [Project Pages](../../conventions/project-plan/010-project-pages.md#order). A
   [Bug-Fix Plan](../../conventions/project-plan/008-bug-fix-plan.md) is not planned through this workflow.
4. **Write the Delivery page last.** It depends on every other page, and writing it first produces a checklist for a
   plan that does not exist yet.
5. **Read the PP back** through `./retriever`, verify its identifier order, and confirm its status line and every
   required page, so later gates judge substance, not missing pages.
6. **Run the post-write gate.** A separate gate, on the complete draft, resolving what only became visible once the plan
   existed. It does not merge into the first gate — see
   [Decision Gates](../../development/planning-capabilities/003-decision-gates.md).
7. **Run the [Quality Gate](../quality/plan-quality-gate.md)**. The plan-maker records its verdict on the PP's main
   page, per [Revisions and Verdicts](../../conventions/project-plan/011-revisions-and-verdicts.md).

## Exit

The PP exists in the wiki at `Status: Ready` with all its pages, both gates have completed with their decisions written
into the plan, and the quality gate has returned a terminal verdict, recorded on the main page.

## Gate Ordering Is Not Negotiable

The two gates ask different questions at different times. Before authoring, the open questions are about approach,
scope, and constraint. After a draft, they are about what the draft revealed — a dependency nobody expected, a seam that
turned out to be in the wrong place.

Running one gate instead of two means asking the second set of questions before the information needed to answer them
exists.
