---
description: >-
  Holds the six-document questions table of the plan-creating-project-plans skill, moved verbatim from its definition so
  the definition fits its word budget.
when_to_use: >-
  Use when deciding what each of a plan's six documents must answer.
---

# Each Document Answers Its Own Question

Moved verbatim from [plan-creating-project-plans](../SKILL.md), which links each section here, per
[Document Word Budget][catalog-document-word-budget].

Each file name is a part of the Technical Plan, as the
[Technical Plan Convention](../../../../repo-governance/conventions/technical-plan.md#parts-of-a-tp) maps it.

## Each Document Answers Its Own Question

| Document        | Answers                           | Fails by                                    |
| --------------- | --------------------------------- | ------------------------------------------- |
| `README.md`     | what is this and where do I start | duplicating the other five                  |
| `brd.md`        | why is this worth doing           | describing the solution instead of the need |
| `prd.md`        | what must be true when it is done | listing tasks instead of testable outcomes  |
| technical shape | how will it be built              | re-arguing whether it should be             |
| `delivery.md`   | what do I do, in order            | describing intentions rather than actions   |
| `learnings.md`  | what did executing it teach       | being written at the end from memory        |

A document that answers someone else's question is the most common defect, and it is invisible while writing — each
paragraph feels relevant. The check is to read each document alone and ask whether it still makes sense.

[catalog-document-word-budget]: https://github.com/wahidyankf/ose-rules/blob/18760a44f7ae4d88e89c0aa79349297f55bb9d9c/repo-governance/conventions/structure/document-word-budget.md
