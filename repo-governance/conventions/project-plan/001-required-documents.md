# Required Documents

Every formal plan is one main wiki page with four child pages, in this order: `BRD - Business Requirement Document`,
`PRD - Product Requirement Document`, `TRD - Technical Requirement Document`, and `Delivery`. The main page is the PP
itself. The one exception is a [Bug-Fix Plan](008-bug-fix-plan.md), which is one page.

| Page      | Answers                                                                                       |
| --------- | --------------------------------------------------------------------------------------------- |
| main page | an overview only                                                                              |
| BRD       | the business goal, the roles it serves, the outcomes, the non-goals, the business risks       |
| PRD       | personas, user stories, acceptance criteria, product scope, product risks                     |
| TRD       | how it will be built, per [Technical Shape](002-technical-shape-and-companions.md)            |
| Delivery  | phases, waves, and steps with their criteria, checkpoints with proof, and the execution graph |

## The Main Page

The main page holds the `Status:` line first, a one-line takeaway, a short Overview (why, scope, done-when, and how),
links to the four child pages, any gate verdicts, and the Learnings section. It holds no design, acceptance criterion,
or checkpoint.

A PP that needs other PPs finished first names them in one Overview line,
`Depends-on: SCOPE-PP-YYYY-NNNN[, ...]`, which `plan-checker` audits and
[Plan Execution](../../workflows/plan/plan-execution.md) resolves before starting.

## Acceptance Criteria

The PRD page gives each acceptance criterion its own H4 heading, `AC-NN: {title}`, followed by its statement or Gherkin
block, grouped under H3 topic headings. The id in the heading is the identifier. No tag line is required.

## No Question or Decision Log

A plan keeps no question log, decision log, or answered-questions section. A resolved question or decision is written
into the page where it applies, as a requirement, a design choice with its reason, or a step. An open question sits on
the TRD, with its options and one recommendation, only while it is open, and no step that depends on it starts.

## Reading Plan File Names

Where a module, workflow, skill, or agent names a plan file, read the page with the same role:

| Plan file named            | PP page                                                |
| -------------------------- | ------------------------------------------------------ |
| `README.md`                | main page Overview, with the status line above it      |
| `brd.md`                   | BRD page                                               |
| `prd.md`                   | PRD page                                               |
| `tech-docs.md`             | TRD page                                               |
| `tech-docs/`               | supporting pages under the TRD page                    |
| `delivery.md`              | Delivery page                                          |
| `learnings.md`             | Learnings section of the main page                     |
| `evidence/` or a plan path | the PP itself: inline text, or an attachment of the PP |

## Why These Pages

The BRD and PRD separate concerns that are routinely conflated: why the work is worth doing, and what the result must
do. The TRD says how it will be built. Collapsing them produces a document that argues for itself, which is exactly the
document nobody can review.

Delivery exists because a plan that cannot be executed step by step has not finished being a plan.

Learnings is the part most often dropped. Execution always discovers things, such as a wrong assumption or a tool that
does not behave as documented. Without a place to put them, those discoveries are lost when they are most valuable, and
the next plan rediscovers them. It is transient by design: see
[Knowledge Capture and Archival](006-knowledge-capture-and-archival.md).

## No Old-Shape Description

No artifact may describe a formal plan as six documents or name plan files as its parts. A description that does is a
defect wherever it lives and however old it is.

## No Time Estimates

Every plan page, and the Delivery page above all, states no time estimate, duration, or date as an effort commitment, at
any stage; work is ordered by dependency, sequence, and resource. The Learnings section is exempt. Everywhere else, in
conversation, execution status, evidence, and Learnings, an estimate is permitted when labelled as one. No automated
check exists; the plan quality gate's semantic audit covers it.
