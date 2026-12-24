# Bug-Fix Plan

A bug-fix plan is the compressed formal plan for one defect, on one page. The defect already answers why the work is
worth doing and what the result must do — the behaviour should not happen — so separate business and product documents
would only restate the report. What a cold executor still needs is the evidence, the cause, and the change.

It is reserved for a defect that blocks the work in hand with no workaround. Any other defect in a consumed tool is
recorded on its project's wiki `Defects` page, not as a PP, under
[Upstream Tool Defects](../../development/upstream-tool-defects.md). Any other
defect becomes a PP only when the owner asks, per [Bug Reports](../bug-reports.md#from-report-to-fix).

## Shape

One PP page, starting at `Status: In progress`, with these sections in this order:

- **Bug Report**
  - Contains: every field [Bug Reports](../bug-reports.md) requires, the version and commit included
- **Duplicate Check**
  - Contains: each search of the `Defects` page, open issues, pull requests, and PPs, with its query and result
- **Root Cause**
  - Contains: the mechanism that produces the symptom, with evidence a reviewer can check
- **Solution**
  - Contains: the change, why it removes the cause, and every reference consulted, cited by URL
- **Delivery**
  - Contains: `## Execution Record`, then labelled checklist items: failing regression test, fix, verification, release
- **Learnings**
  - Contains: what executing it taught, routed before archival

Its title starts with `Fix` and names the symptom, not the suspected cause:
`OSEP-TOL-XYZ-PP-2026-0012 - Fix gate skips renamed files`, where `XYZ` stands for a registered project code.

## What Makes Each Section Useful

**Root Cause** separates the symptom from the mechanism. It names where the behaviour comes from — a file and line, a
commit, a condition — and shows why: a minimal reproduction, a trace, or the failing assertion. "The parser is buggy" is
a symptom restated; "an empty path reaches the matcher at this line and matches nothing" is a cause. A cause that is
still a hypothesis says so and states the test that would confirm it.

**Solution** says why the change removes the cause rather than the symptom, and which conditions it covers beyond the
reported one. Research before choosing: the tool's own documentation, the specification or upstream behaviour it
implements, and prior reports of the same failure, found by searching the web as well as the repository. Cite each with
its URL, primary sources first. An approach copied from a source names the source.

**Delivery** starts with a regression test that fails for the reported reason, so the fix is proven rather than
asserted. Its checkpoints are the failing regression test, fix, verification, and release, and its phases and steps
state entry criteria, invariants, and exit criteria, as the [Delivery Contract](003-delivery-contract.md) requires.

## What It Is Exempt From

- **[Required Documents](001-required-documents.md):** it is the one plan with one page; its sections take the roles of
  the main page and the four child pages.
- **[Status](../project-plan.md#status):** it starts `In progress`, never `Ready`, and closes at `Done` like any PP.
- **The decision gates in [Workflows and Skills](004-workflows-and-skills.md):** a defect has one correct behaviour, so
  there is nothing to interview about.
- **Authorization in the [plan lifecycle](../plan-lifecycle.md#authorization):** it needs no separate request when
  written under [Upstream Tool Defects](../../development/upstream-tool-defects.md), or when the owner asks. That
  standing request also directs its plan quality gate, its execution, its archival, and its release: once the PP exists,
  run the gate on it, execute only on a `PASS` or `PASS_WITH_FINDINGS` verdict, resolving non-blocking rows as Upstream
  Tool Defects step 5 says, archive it on a permitting execution check, and release the fix once its tests pass, without
  a further prompt.

Every other plan rule holds: the identifier, one status, no time estimates, the execution record, knowledge capture,
and archival.

## When It Stops Being One

A fix that needs a design decision, changes an interface its consumers rely on, or needs more than one delivery unit is
not a bug-fix plan. Expand it in place to the main page and four child pages, keeping its id, and run the decision gates
before continuing.

## Creating the Plan First

The PP exists in the owning project's Project Plan section before any fix is committed. A parallel finder's duplicate
check then sees it, and the fix follows in its own change.
