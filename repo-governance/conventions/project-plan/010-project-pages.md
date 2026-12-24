# Project Pages

[Back to Project Plan Convention](../project-plan.md)

## Order

Each project in the oseplatform wiki has three child documents, in this order: `Introduction`, `Design Documents`, and
`Project Plan`, plus a fourth, `Defects`, after them only where an upstream defect is recorded against the project, with
one child page per defect, per [Upstream Tool Defects](../../development/upstream-tool-defects.md). `Design Documents`
holds `Context`, `Container`, `Component`, then one `Deployment - <environment>` page per environment documented in the
repository. Production comes first, then environments in reverse promotion order, with CI last when a workflow actually
runs the application. A collection of two or more projects has a `System Landscape` under the collection's first child,
`Introduction`. A retired environment or Landscape carries `Status: retired` on its first line and keeps its position
until the owner approves removal. PP statuses follow the [Project Plan status rule](../project-plan.md#status). An
existing `Technical Plan` section is read as `Project Plan`, per [Earlier Technical
Plans](013-earlier-technical-plans.md).

`Project Plan` holds the project's PPs in ascending identifier order, earlier TPs first. After creating a PP, the
plan-maker reads the parent's children, moves the new PP to its sorted position using the
[operating-outline skill](../../../.agents/skills/operating-outline/SKILL.md#writes) move command with the same parent,
collection and `--index`, and reads the order back. Followed: the tree reads in that order. Violated: a required page
is missing or out of order,
or an obsolete environment or Landscape lacks the retired mark.

## Design Documents Are the Latest Snapshot

A project's Design Documents describe its system as it is now. A PP is a record of work, never the current picture: a
reader who wants to know how the system works reads the Design Documents, not the PPs that changed it.

Each Design Documents page represents one of the adopted [C4 diagram types](https://c4model.com/diagrams): System
Context, Container, Component, or Deployment. The collection's System Landscape is a separate page. Context and
Landscape describe people and software systems without technology. Container shows applications, services, processes
and data stores; build steps and libraries are supporting details. Each Component diagram shows one container.
Deployment places container instances on titled deployment nodes, with a node table. Source code, tests and
specifications live in the repository.

In this repository the as-built C4 model also lives beside the code, in the `architecture.md` files under
[`specs/apps/`](../../../specs/apps/README.md), maintained under
[specification maintenance](../../development/specification-maintenance.md). The wiki pages summarise that model for
readers outside the repository and never contradict it.

## A PP Closes Only After Its Design Documents Match

When a PP changes what its project's Design Documents, including Deployment, or its collection's System Landscape
describe, the affected pages and `specs/` architecture files are updated to match the result before `Status: Done`.
A Deployment page reflects the applied state after verified apply, or merge when there is no apply step, or closure
when there is neither. A PP whose work changes none of those pages says so in Delivery. Followed: each `Done` PP's
affected pages and specifications reflect its result, or Delivery records that none needed a change. Violated: a PP
is `Done` while an affected page still describes the system before its work. The
[Execution Check](../../workflows/plan/plan-execution-check.md) blocks archival on this.

## Diagrams

Each C4 diagram has a visible scoped type heading, an `accTitle`, a Key explaining every fill, frame and line style,
and a one-way arrow with a specific verb phrase. Container and Deployment arrows and Component arrows leaving the
container name their technology. Nodes name their kind and role, with technology for containers, components and
deployment nodes. The text repeats every relationship. Credentials and environment values stay out of every label,
Key and table. Documented LAN and tailnet addresses are permitted in the wiki as the skill specifies. Every Mermaid
diagram also follows the diagram rule of the
[operating-outline skill](../../../.agents/skills/operating-outline/SKILL.md): the accessible palette of
[Markdown visualizations](../markdown-visualizations.md).
