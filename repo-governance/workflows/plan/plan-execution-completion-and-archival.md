# Complete and Archive

Archival of a Technical Plan (TP) means setting `Status: Done`, per the
[Technical Plan Convention](../../conventions/technical-plan.md#status).

1. Before the check, bring the project's Design Documents (the wiki pages `Context`, `Container`, and `Component`)
   and the affected `specs/apps/**/architecture.md` files in line with the result, or record in the Delivery section
   that none needed a change, per [Project Pages](../../conventions/technical-plan/010-project-pages.md).
2. Run the [execution check](plan-execution-check.md) once every substantive item is terminal and require its verdict to
   permit `Status: Done`. Never re-run the quality gate here. Reconcile all items, criteria, learnings, specifications,
   documentation, rules, and tests with delivery.
3. After any required drain, stop every unneeded non-production server, watcher, candidate, and temporary proxy; retain
   only the active route and intentional rollback capacity. Record proof or stay in progress.
4. Tear down what the TP created here under the [integration path](../../conventions/integration-path.md): remove its
   worktree, delete its local branch, and delete that branch on `origin`. Wait until every delivery unit that used the
   worktree has landed; a `partial` or failed run retains them and records why. Record proof of each removal.
5. Give dormant conditionals a dated, evidenced `Not triggered`; never claim execution. Stay in progress while any
   required outcome, activated conditional, gate, dependency, or human action remains.
6. Run the archival sequence that
   [Knowledge Capture and Archival](../../conventions/technical-plan/006-knowledge-capture-and-archival.md) fixes,
   dated from the final-checkpoint local date. Record outcomes, proof, and deviations in the Delivery section, set
   `Status: Done` through `./retriever` with `--last-revision`, update every live reference that still treats the TP
   as open, then verify links and maps with the repository gate.
7. When authorized, commit the execution check's row in the
   [Technical Plan Ledger](../../../docs/reference/technical-plan-ledger.md) and any reference updates together, and
   land them through the integration path. Commit and push need separate authorization. Complete the environment list
   only after verification.
