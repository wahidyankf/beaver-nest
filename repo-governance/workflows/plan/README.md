# Plan Workflows

The plan lifecycle, from a request to a finished Project Plan (PP) at `Status: Done`. Every PP is in the oseplatform
wiki, per the [Project Plan Convention](../../conventions/project-plan.md). Execution also runs a
[local plan file](../../conventions/project-plan/012-two-tiers-and-local-plans.md).

## Directory Map

- [Plan execution](plan-execution.md) runs one explicitly selected PP, or one local plan file, checkpoint by checkpoint
  with synchronized task tracking.
- [Plan execution completion and archival](plan-execution-completion-and-archival.md) finishes a PP with the
  execution-check verdict, teardown, matching Design Documents and System Landscape, and `Status: Done`.
- [Plan execution check](plan-execution-check.md) judges a PP's finished execution in a fixed order and records the
  verdict that `Status: Done` requires.
- [Plan planning](plan-planning.md) creates a complete PP in the wiki when the owner asks, bounded by two sequential
  decision gates.
