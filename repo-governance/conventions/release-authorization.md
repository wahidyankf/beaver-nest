# Release Authorization

An agent never runs a production release. The human runs it; see
[production data access](production-data-access.md#production-release) for the steps this covers and why.

Authorization means the user has approved a revision for the human-run production release. It lets the agent hand over
the release commands. It never lets the agent run them.

## Requirements

- Hand over the release commands for a revision only when the user has explicitly approved releasing it, or a
  user-approved plan explicitly includes the release step.
- Before the handover, prepare everything short of production: the gates, the build proof, and dry runs that touch no
  production store. Hand over each command with one line saying what it does and what result to paste back.
- One approval for a revision covers that revision's entire documented release sequence (see the
  [release guide](../../docs/how-to-guides/releasing-bnest.md)). Hand over the whole sequence together. Do not ask for a
  second confirmation between its steps.
- A `queued` or `deferred` result (another release holds the host lock, or HIPPO withheld capacity) is not a failure.
  When the human pastes one back, hand over the same command again once its cause clears, without asking for approval
  again.
- A different revision, or a release not already covered by a standing approval, needs its own confirmation.
- Do not infer approval from a request to fix, test, land, or merge code; landing a change and releasing it remain
  separately authorized.

Bounding approval to the revision, not the individual step, keeps an approved release moving through its full documented
sequence without repeated interruption, while still requiring a human decision before a new revision reaches
production.
