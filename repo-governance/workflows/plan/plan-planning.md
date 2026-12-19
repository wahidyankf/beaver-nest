# Planning

## Entry

Someone has explicitly asked for a formal plan, per the
[plan lifecycle](../../conventions/plan-lifecycle.md#authorization); Plan mode alone never authorizes one. Every plan is
a Technical Plan (TP) in the oseplatform wiki, per the
[Technical Plan Convention](../../conventions/technical-plan.md).

## Sequence

1. **Inspect before asking.** Read the repository — its instructions, its current state, the surfaces the work touches —
   so the first gate presents real choices rather than questions the repository already answers.
2. **Run the pre-write gate.** Every material branch is resolved here, and **no plan part is written until it
   completes**. A plan written first and questioned afterwards has already committed to the answers. The gate also
   confirms the TP title and the owning project, and asks whether each delivery unit changes what a document describes;
   one that does carries a [Docs Propagation](../quality/docs-propagation.md) item. A unit that changes what the
   project's Design Documents, its collection's System Landscape, or a `specs/apps/**/architecture.md` file describes
   carries an item that updates them,
   per [Project Pages](../../conventions/technical-plan/010-project-pages.md).
3. **Author all six parts as one TP.** Overview, BRD, PRD, one technical shape, Delivery, and Learnings, each a section
   of the TP, as the convention's [Parts of a TP](../../conventions/technical-plan.md#parts-of-a-tp) table maps them.
   Create the TP in the owning project's `Technical Plan` section through `./retriever`, per the `operating-outline`
   skill, numbered per [Number Allocation](../../conventions/technical-plan.md#number-allocation), with
   `Status: Ready` as its first line. Move it to its sorted position per
   [Project Pages](../../conventions/technical-plan/010-project-pages.md#order).
   A [Bug-Fix Plan](../../conventions/technical-plan/008-bug-fix-plan.md) is not
   planned through this workflow. The parts and their rules are the
   [Technical Plan Convention](../../conventions/technical-plan.md)'s; this workflow does not restate them.
4. **Write the Delivery section last.** It depends on every other part, and writing it first produces a checklist for a
   plan that does not exist yet.
5. **Read the TP back** through `./retriever`, verify its identifier order per
   [Project Pages](../../conventions/technical-plan/010-project-pages.md#order), and confirm its status line and every
   required part, so later gates
   judge substance, not missing sections.
6. **Run the post-write gate.** A separate gate, on the complete draft, resolving what only became visible once the plan
   existed. It does not merge into the first gate — see
   [Decision Gates](../../development/planning-capabilities/003-decision-gates.md).
7. **Run the [Quality Gate](../quality/plan-quality-gate.md)**. The plan-maker records its verdict as a row of the
   [Technical Plan Ledger](../../../docs/reference/technical-plan-ledger.md), per
   [Revisions and Ledger](../../conventions/technical-plan/011-revisions-and-ledger.md).

## Exit

The TP exists in the wiki at `Status: Ready` with all six parts, both gates have completed and left decision records,
and the quality gate has returned a terminal verdict, recorded in the ledger.

## Gate Ordering Is Not Negotiable

The two gates ask different questions at different times. Before authoring, the open questions are about approach,
scope, and constraint. After a draft, they are about what the draft revealed — a dependency nobody expected, a seam that
turned out to be in the wrong place.

Running one gate instead of two means asking the second set of questions before the information needed to answer them
exists.
