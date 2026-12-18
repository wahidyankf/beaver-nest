# Technical Plan Ledger

One row per gate verdict on a Technical Plan (TP), per the
[Technical Plan Convention](../../repo-governance/conventions/technical-plan.md#ledger). A TP lives in the oseplatform
wiki; this table is the tracked record of each gate that judged one. Revision is the TP's revision when the verdict
was recorded, read after the gate's last repair, so it is defined for every verdict, `FAIL` with no progress included,
and the next revision check compares against it. No row names the wiki host
or a workspace address, and none holds a credential.

| TP id | Revision | Gate | Verdict | Evidence | Commit | Date |
| ----- | -------- | ---- | ------- | -------- | ------ | ---- |
