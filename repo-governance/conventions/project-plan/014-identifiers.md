# Identifiers

[Back to Project Plan Convention](../project-plan.md)

[Identifier](../project-plan.md#identifier) states the format of a Project Plan (PP) id. This module holds its reason,
the observations that show each rule followed or violated, its earlier form, and its enforcement.

Reason: the id alone says which collection owns the plan, and whether it serves one project or several.

## Observations

- **Several projects.** Followed: the title carries `{COLLECTION}-GEN`. Violated: it carries one project's category and
  code, or a category in place of `GEN`.
- **One project.** Followed: the title carries that project's registered category and code. Violated: it carries `GEN`,
  lacks either part, or names another project.
- **Registered code.** Followed: the registry page lists the code before the plan is created. Violated: a title carries
  a code the page does not list.
- **Numbering.** Followed: the first plan of a scope in a year is `0001`, and each later one adds one. Violated: a
  number continues another scope's count.
- **Registry text.** Followed: a tracked file names the registry page and the categories only. Violated: it copies a
  registry row.

## Earlier Form

A plan titled `{COLLECTION}-PP-{YYYY}-{NNNN}`, with neither `GEN` nor a category and code, keeps that id until the
owner renames it. No agent renames one on its own, and a `Depends-on` line may name it. A renamed plan takes the next
free number of its new scope, not its earlier number. That rename is the one change an id takes.

## Enforcement

Unenforced by decision: a plan title lives in the wiki, which no repository gate reads, and the registry is there too.
