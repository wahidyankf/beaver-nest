# Project Plan Convention

A Project Plan (PP) is a durable, checkable record of intended work. It exists so that someone absent from its design,
even a cold executor months later, can carry it out, verify it, and know when it is finished. Every wiki plan the
modules below describe is a PP: a formal plan or a Bug-Fix Plan. Smaller work uses a local tier, per [Two Tiers and
Local Plans](project-plan/012-two-tiers-and-local-plans.md).

## Where a PP Lives

A PP is one main page in the oseplatform Outline wiki, with its child pages, under the `Project Plan` section of the
project that owns the work. A plan that spans several projects of one collection sits in the collection's top-level
`Project Plan` section. No repository folder holds plans, and no plan content is committed here. Read and write a PP
only through `./retriever`, per the [operating-outline skill](../../.agents/skills/operating-outline/SKILL.md). A
repository file names a PP by its id, never by the wiki host or a workspace address.

A project's wiki pages, their order, its Design Documents, and its collection's System Landscape follow
[Project Pages](project-plan/010-project-pages.md); a PP is a record of work, not that snapshot.

A PP is created or changed only when the owner asks, per the [plan lifecycle](plan-lifecycle.md#authorization). After
that, creates and updates run without a dry run or an approval question; a delete still needs approval, per the skill.

## Identifier

The title is `{SCOPE}-PP-{YYYY}-{NNNN} - {outcome}`. `{SCOPE}` is one of:

- `{COLLECTION}-GEN` for a plan that spans more than one project, whatever their categories.
- `{COLLECTION}-{CATEGORY}-{PROJECT}` for one project's plan.

`{COLLECTION}` is the wiki collection that holds the plan: `WKFP` (WKF Projects), `OSEP` (OSE Projects), or `VACTIP`
(Vacti Projects). `{CATEGORY}` is `APP` (application or product), `TOL` (tool, library, or CLI), `SIT` (site), or `INF`
(infrastructure). `{PROJECT}` is a three-letter code, registered on the wiki page `Project Plans` of The Blueprint
before the project's first plan. Never invent one, and copy no registry row here.

`{YYYY}` is the year the PP is created. `{NNNN}` is a four-digit zero-padded number, counted per `{SCOPE}` and year from
`0001`. Examples are `OSEP-GEN-PP-2026-0007 - Retire the legacy importer` and `OSEP-TOL-XYZ-PP-2026-0001`. The id is the
`{SCOPE}-PP-{YYYY}-{NNNN}` part. It never changes, even when the title does, save per
[Identifiers](project-plan/014-identifiers.md). Branch names, worktree paths, and `local-tmp/` folders use its lowercase
form.

## Number Allocation

Before creating a PP, list every current-year title of its `{SCOPE}`, and the trash:

```text
./retriever -o json outline documents search-titles "{SCOPE}-PP-{YYYY}-" --status-filter published,archived,draft \
  --limit 100 --offset 0
./retriever -o json outline documents deleted --limit 100 --offset 0
```

Each command returns one page. Raise `--offset` by 100 until a page holds fewer than 100 items. The first command
covers published, archived, and draft pages, and exits `1` with an empty result when none matches. The second lists all
trashed pages, so keep the titles that start with the prefix.

The number is the highest found plus one, or `0001` when none is. After the create, search that id again.
When two PPs carry it, the one with the earlier Outline `createdAt` keeps it; the other writer stops and reports both to
the owner, deleting neither. A number is never reused. The wiki may purge its trash, so an agent never deletes a PP's
main page, neither to the trash nor with `--permanent`.

## Status

A PP carries exactly one status, as the first line of its main page: `Status: Ready`, `Status: In progress`, or
`Status: Done`.

| Status        | Means                                                  |
| ------------- | ------------------------------------------------------ |
| `Ready`       | complete and waiting; not being executed               |
| `In progress` | being executed                                         |
| `Done`        | the Execution Check recorded a verdict that permits it |

Status moves forward from `Ready` to `In progress` to `Done`, with one reverse edge: a PP that turns out not to be
ready returns from `In progress` to `Ready`. A [Bug-Fix Plan](project-plan/008-bug-fix-plan.md) starts `In progress`.
There is no idea stage, no backlog, and no lifecycle folder. Closing a plan, called archival in the modules, means
setting `Status: Done`.

## Permitted Content

A PP may carry what a cold executor needs: commands, repository paths, revisions, host names, and LAN and tailnet
addresses. It never carries a password, secret, token, private key, API key, or any other credential, whole or partly
masked; a placeholder such as `<api-token>` stands in for one. The wiki host and workspace address stay out of every
repository file, commit, and pull request that names a PP, under
[public-repository data safety](public-repository-data-safety.md).

## Revisions and Gate Verdicts

Every write to a PP page returns a revision number, which gates and execution use to detect an edit by someone else.
Each gate verdict is recorded on the PP's main page, and no tracked file holds verdicts. [Revisions and
Verdicts](project-plan/011-revisions-and-verdicts.md) is the one definition of both.

## Earlier Technical Plans

A plan titled `TP-{YYYY}-{NNNN}` keeps that id until the owner renames it. Read it per
[Earlier Technical Plans](project-plan/013-earlier-technical-plans.md).

## Modules

1. [Required Documents](project-plan/001-required-documents.md)
2. [Technical Shape and Ordered Companions](project-plan/002-technical-shape-and-companions.md)
3. [Delivery Contract](project-plan/003-delivery-contract.md)
4. [Workflows and Skills](project-plan/004-workflows-and-skills.md)
5. [Evidence and Quality](project-plan/005-evidence-and-quality.md)
6. [Knowledge Capture and Archival](project-plan/006-knowledge-capture-and-archival.md)
7. [Portability](project-plan/007-portability.md)
8. [Bug-Fix Plan](project-plan/008-bug-fix-plan.md)
9. [Execution Graph and Recovery](project-plan/009-dependency-graph-and-recovery.md)
10. [Project Pages](project-plan/010-project-pages.md)
11. [Revisions and Verdicts](project-plan/011-revisions-and-verdicts.md)
12. [Two Tiers and Local Plans](project-plan/012-two-tiers-and-local-plans.md)
13. [Earlier Technical Plans](project-plan/013-earlier-technical-plans.md)
14. [Identifiers](project-plan/014-identifiers.md)

## Source

Adopted from the shared [ose-rules](https://github.com/wahidyankf/ose-rules) catalog at catalog head
`b7006918124b4500f304c43a993f42240598fe9c`, in this repository's words and with its stricter rules kept.

## What This Convention Does Not Decide

It does not decide what a project should plan or how large a plan should be. The work a PP describes lands through this
repository's [integration path](integration-path.md): a pull request from a `worktrees/` checkout.
