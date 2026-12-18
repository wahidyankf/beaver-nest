# Project Pages

[Back to Technical Plan Convention](../technical-plan.md)

## Order

Each project in the oseplatform wiki has three child documents, in this order: `Introduction`, `Design Documents`, and
`Technical Plan`. `Design Documents` holds `Context`, `Container`, and `Component`, in that order. `Technical Plan`
holds the project's TPs in ascending number order. Followed: a project's tree reads in that order. Violated: one of
these pages is missing or out of order.

## Design Documents Are the Latest Snapshot

A project's Design Documents describe its system as it is now. A TP is a record of work, never the current picture: a
reader who wants to know how the system works reads the Design Documents, not the TPs that changed it.

They have three pages, one per level of the C4 model up to its component level: `Context`, `Container`, and
`Component`. No page joins two levels, and there is no Code page, because source code, its tests, and its
specifications are the strongest documentation of the code.

In this repository the as-built C4 model also lives beside the code, in the `architecture.md` files under
[`specs/apps/`](../../../specs/apps/README.md), maintained under
[specification maintenance](../../development/specification-maintenance.md). The wiki pages summarise that model for
readers outside the repository and never contradict it.

## A TP Closes Only After Its Design Documents Match

When a TP's work changes what its project's Design Documents describe, they are updated to match the result before the
TP is set to `Status: Done`, together with the affected `specs/` architecture files. A TP whose work changes nothing
they describe says so in its Delivery section. Followed: each `Done` TP's result is in its project's Design Documents
and specifications, or its Delivery records that none needed a change. Violated: a TP is `Done` while its project's
Design Documents still describe the system before its work. The
[Execution Check](../../workflows/plan/plan-execution-check.md) blocks archival on this.

## Diagrams

Every Mermaid diagram on these pages follows the diagram rule of the
[operating-outline skill](../../../.agents/skills/operating-outline/SKILL.md): the accessible palette of
[Markdown visualizations](../markdown-visualizations.md).
