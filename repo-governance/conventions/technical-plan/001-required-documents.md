# Required Documents

Every formal plan contains six documents, which its TP holds as the parts the [Technical Plan
Convention](../technical-plan.md#parts-of-a-tp) maps. Not five, and not five plus an optional sixth. The one exception
is a [Bug-Fix Plan](008-bug-fix-plan.md), whose single document carries the six roles as sections.

| Document            | Answers                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------- |
| `README.md`         | status, context, scope, approach, dependencies, and how to navigate the plan                 |
| `brd.md`            | the business goal, the roles it serves, the outcomes, the non-goals, the business risks      |
| `prd.md`            | personas, user stories, testable acceptance criteria, product scope, product risks           |
| one technical shape | how it will actually be built — see [Technical Shape](002-technical-shape-and-companions.md) |
| `delivery.md`       | the ordered, granular, execution-grade checklist and its proof                               |
| `learnings.md`      | what was discovered while executing, held until it is routed somewhere durable               |

The technical shape is one of the six, not an addition to them. A TP therefore holds six sections when the technical
shape is one section, and five sections plus child documents when it is split.

## Why Six

The first three separate concerns that are genuinely different and are routinely conflated: why the work is worth doing,
what the result must do, and how it will be built. Collapsing them produces a document that argues for itself, which is
exactly the document nobody can review.

`delivery.md` exists because a plan that cannot be executed step by step has not finished being a plan.

`learnings.md` is the sixth and the one most often dropped. Execution always discovers things — a wrong assumption, a
tool that does not behave as documented, a rule that turned out to be load-bearing. Without a place to put them, those
discoveries are lost at exactly the moment they are most valuable, and the next plan rediscovers them. It is transient
by design: see [Knowledge Capture and Archival](006-knowledge-capture-and-archival.md).

## No Five-Document Rule

`learnings.md` is not optional, and no artifact in a repository may say otherwise. This applies to every place a plan's
contents can be described: governance prose, skills, agent definitions, workflows, templates, validators, and repository
instructions.

A repository adopting this convention must search its live corpus for descriptions of plan contents and correct every
one that enumerates five documents. Leaving one behind is not a cosmetic inconsistency — it is a live rule contradicting
another live rule, and an executor following it will produce a plan that fails validation for a reason the text told it
was correct.

Any five-document description that remains is a defect regardless of where it lives or how old it is.

## No Time Estimates

Every plan document except `learnings.md` states no time estimate, duration, or date as an effort commitment,
at any stage; they order work by dependency, sequence, and resource. An estimate there reads as a commitment
the plan system does not make, and nothing verifies it. Everywhere else — conversation, execution status, evidence, and
`learnings.md` — an estimate is permitted when labelled as one. No automated check exists; the plan quality gate's
semantic audit covers it.
