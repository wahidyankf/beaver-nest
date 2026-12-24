# Earlier Technical Plans

[Back to Project Plan Convention](../project-plan.md)

Plans written before the Project Plan are titled `TP-{YYYY}-{NNNN} - {title}`. Each keeps its id and title until the
owner renames it. No agent renames, reshapes, or moves one on its own.

Read such a plan as a PP, as follows:

- Its one document holds the level-two sections `Overview`, `BRD`, `PRD`, `Tech Docs`, `Delivery`, and `Learnings`,
  which stand for the main page, BRD, PRD, TRD, Delivery, and Learnings. Its `NNN - Title` child documents are
  supporting pages.
- A project's `Technical Plan` section is read as its `Project Plan` section until the owner renames it, and a new PP of
  that project goes there.
- Its delivery items are checkpoints, run in the order and phases written; it need not be rewritten into waves and
  steps.
- An `[AI]` item is an agent's. A `[HUMAN]` item still waits for the owner until the owner changes it.
- A `Depends-on` line may name TP ids.
- A new gate verdict is recorded near the top of its document, below the status line.

PP numbers are counted apart from TP numbers.

The former ledger file, `docs/reference/technical-plan-ledger.md`, held no verdict row when removed; commit
`569e831deb17ea5d8551c54ed359d627e7af3e7d` still holds it.
