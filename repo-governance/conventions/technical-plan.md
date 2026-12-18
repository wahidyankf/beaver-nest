# Technical Plan Convention

A Technical Plan (TP) is a durable, checkable record of intended work. It exists so that someone who was not present
when the work was designed, including a cold executor picking it up months later, can carry it out, verify it, and know
when it is finished. Every formal plan and bug-fix plan the modules below describe is a TP.

## Where a TP Lives

A TP is one document in the oseplatform Outline wiki, under the `Technical Plan` section of the project that owns the
work. No repository folder holds plans, and no plan content is committed here. Read and write a TP only through
`./retriever`, per the [operating-outline skill](../../.agents/skills/operating-outline/SKILL.md). A repository file
names a TP by its id, never by the wiki host or a workspace address.

A project's wiki pages, their order, and its Design Documents, the latest snapshot of its system, follow
[Project Pages](technical-plan/010-project-pages.md); a TP is a record of work, not that snapshot.

A TP is created or changed only on an explicit user request, per the
[plan lifecycle](plan-lifecycle.md#authorization). Once that request exists, creates and updates run without a dry run
or an approval question; a delete still needs approval, per the skill.

## Identifier

The title is `TP-{YYYY}-{NNNN} - {title}`: the year the TP is created, a four-digit zero-padded number, and a short
title naming the outcome, for example `TP-2026-0007 - Retire the legacy importer`. The id is the `TP-{YYYY}-{NNNN}`
part. It never changes, even when the title does.

## Number Allocation

Before creating a TP, list every title starting with `TP-{YYYY}-` for the current year:
`./retriever -o json outline documents search-titles "TP-{YYYY}-" --status-filter published,archived,draft`, reading
every page. The number is one more than the highest found there, drafts and archived TPs included, or in the
[ledger](#ledger), whichever is higher; `0001` when neither has one. After the create, search that id again; a
duplicate stops the work for the owner. A number is never reused.

## Status

A TP carries exactly one status, as the first line of its text: `Status: Ready`, `Status: In progress`, or
`Status: Done`.

| Status        | Means                                                  |
| ------------- | ------------------------------------------------------ |
| `Ready`       | complete and waiting; no Delivery item has started     |
| `In progress` | being executed                                         |
| `Done`        | the Execution Check recorded a verdict that permits it |

Status moves forward from `Ready` to `In progress` to `Done`, with one reverse edge: a TP that turns out not to be ready
returns from `In progress` to `Ready`. A [Bug-Fix Plan](technical-plan/008-bug-fix-plan.md) starts `In progress`.
There is no idea stage, no backlog, and no lifecycle folder. Closing a plan, called archival in the modules, means
setting `Status: Done`.

## Parts of a TP

A TP holds the parts [Required Documents](technical-plan/001-required-documents.md) names, each as a level-two section
of the TP document. A technical part too long for one section becomes child documents under the TP, titled
`NNN - {title}` in reading order, per [Technical Shape](technical-plan/002-technical-shape-and-companions.md). Where a
module, workflow, skill, or agent names a plan file, read the TP part with the same role:

| Plan file named            | TP part                                                |
| -------------------------- | ------------------------------------------------------ |
| `README.md`                | `Overview` section, with the status line above it      |
| `brd.md`                   | `BRD` section                                          |
| `prd.md`                   | `PRD` section                                          |
| `tech-docs.md`             | `Tech Docs` section                                    |
| `tech-docs/`               | child documents under the TP                           |
| `delivery.md`              | `Delivery` section                                     |
| `learnings.md`             | `Learnings` section                                    |
| `evidence/` or a plan path | the TP itself: inline text, or an attachment of the TP |

A TP that needs other TPs finished first names them in one `Overview` line, `Depends-on: TP-YYYY-NNNN[, ...]`, which
`plan-checker` audits and [Plan Execution](../workflows/plan/plan-execution.md) resolves before starting.

## Permitted Content

A TP may carry what a cold executor needs: commands, repository paths, revisions, host names, and LAN and tailnet
addresses. It never carries a password, secret, token, private key, API key, or any other credential, whole or partly
masked; a placeholder such as `<api-token>` stands in for one. The wiki host and workspace address stay out of every
repository file, commit, and pull request that names a TP, under
[public-repository data safety](public-repository-data-safety.md).

## Frozen Revision

`plan-checker`, `plan-fixer`, and `plan-execution-checker` judge a TP at one Outline revision number. The caller reads
the TP with `./retriever -o json outline documents get <id>` and records its revision number before the first audit.
Every audit reads that revision's text. Each `plan-fixer` write raises the revision, so before each write the fixer
reads the TP again and passes that revision as `--last-revision <n>`. The caller freezes again at the start of every
cycle and records each cycle's revision in the ledger; only a change by someone else ends the gate `BLOCKED` with cause
`input-changed`.

## Ledger

Each gate verdict on a TP becomes one row of the tracked [Technical Plan
Ledger](../../docs/reference/technical-plan-ledger.md): the TP id, the TP's revision at the verdict, read after the last
repair, the gate, the verdict (`PASS`, `PASS_WITH_FINDINGS`, `FAIL`, or `BLOCKED`), the evidence, the commit SHA of this
repository the gate ran against, and the date. The row lands through the [integration path](integration-path.md), in the
pull request of the work it judges or one of its own. The ledger names no wiki host or workspace address and holds no
credential. The gate's row-by-row working ledger stays uncommitted under `local-tmp/`, per the [Quality Gate
Contract](../development/quality-gate-contract.md).

## Modules

1. [Required Documents](technical-plan/001-required-documents.md)
2. [Technical Shape and Ordered Companions](technical-plan/002-technical-shape-and-companions.md)
3. [Delivery Contract](technical-plan/003-delivery-contract.md)
4. [Workflows and Skills](technical-plan/004-workflows-and-skills.md)
5. [Evidence and Quality](technical-plan/005-evidence-and-quality.md)
6. [Knowledge Capture and Archival](technical-plan/006-knowledge-capture-and-archival.md)
7. [Portability](technical-plan/007-portability.md)
8. [Bug-Fix Plan](technical-plan/008-bug-fix-plan.md)
9. [Dependency Graph and Recovery](technical-plan/009-dependency-graph-and-recovery.md)
10. [Project Pages](technical-plan/010-project-pages.md)

## What This Convention Does Not Decide

It does not decide what a project should plan or how large a plan should be. The work a TP describes lands through this
repository's [integration path](integration-path.md): a pull request from a `worktrees/` checkout.
