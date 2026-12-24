# Complete and Archive

Archival of a Project Plan (PP) means setting `Status: Done`, per the
[Project Plan Convention](../../conventions/project-plan.md#status).

1. Before the check, bring the affected Design Documents, including Deployment, the collection's System Landscape,
   and `specs/apps/**/architecture.md` files in line with the result, or record on the Delivery page
   that none needed a change, per [Project Pages](../../conventions/project-plan/010-project-pages.md).
2. After any required drain, stop every unneeded non-production server, watcher, candidate, and temporary proxy; retain
   only the active route and intentional rollback capacity. Record proof or stay in progress.
3. Give dormant conditionals a dated, evidenced `Not triggered`; never claim execution. Stay in progress while any
   required outcome, activated conditional, gate, dependency, or owner step remains.
4. Run the [execution check](plan-execution-check.md) once every substantive checkpoint is terminal and require its
   verdict to permit `Status: Done`. Never re-run the quality gate here. Reconcile all items, criteria, learnings,
   specifications, documentation, rules, and tests with delivery.
5. Tear down what the PP created here under the [integration path](../../conventions/integration-path.md): remove its
   worktree, delete its local branch, and delete that branch on `origin`. Wait until every delivery unit that used the
   worktree has landed; a `partial` or failed run retains them and records why. Record proof of each removal, then have
   the execution checker confirm it in a closing pass of its Cleanup question, added to the recorded verdict.
6. Run the archival sequence that
   [Knowledge Capture and Archival](../../conventions/project-plan/006-knowledge-capture-and-archival.md) fixes,
   dated from the final-checkpoint local date. Record outcomes, proof, and deviations on the Delivery page, set
   `Status: Done` through `./retriever` with `--last-revision`, update every live reference that still treats the PP
   as open, then verify links and maps with the repository gate.
7. When authorized, commit any reference updates and land them through the integration path. Commit and push need
   separate authorization. Complete the environment list only after verification.
