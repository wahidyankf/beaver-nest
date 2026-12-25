# Pull Request Merge

Merging is an external, irreversible action on the trunk, and its authority comes from the hardened preconditions below
rather than from a prompt at the moment of merging. Once all of them hold, an agent merges by default; a human gate
applies only where a plan's own step, an earlier plan's `[HUMAN]` item included, says so. Preconditions are evaluated
per merge, and satisfying them for one pull request says nothing about the next. This authority covers the merge alone:
the commits and pushes that built the branch stay separately authorized under the [commit-authorization
convention](commit-authorization.md).

## Preconditions

All five must hold at the moment of merge:

- **Exact-head quality gate.** The `Quality gate` check from
  [`pr-quality-gate.yml`](../../.github/workflows/pr-quality-gate.yml) is green for the pull request's current head SHA
  and its current base branch. A run against an earlier head or a different base is stale evidence and authorizes
  nothing.
- **Harness leak verdict on that same head.** Every push that built the branch passed the
  [push leak review](../workflows/quality/pr-leak-review/002-push-review.md) of each outgoing range. The delivery
  harness merges only on a `pass` verdict from a fresh-context [leak review](../workflows/quality/pr-leak-review.md) of
  the head it is about to merge, checked against the [data-safety convention](public-repository-data-safety.md), and
  refuses `findings`, `failed`, and `stale` results. Pin the head SHA before reading. A push that moves the head voids
  the result; review the new head once, never accumulate a streak of clean runs. Report a finding by category, location,
  and remediation, and never by repeating the value. An optional audit comment is not this precondition, and a review
  the harness did not run is not either.
- **Branch currency.** The branch is current with `main`, brought forward by rebase, and GitHub reports no conflict.
- **Conversations.** Every review conversation is resolved, or dismissed by the user. A review is not required for a
  merge by the code owner's account, but a merge by any other account needs the code owner's approval. Conversations one
  produced still bind.
- **Surface gates.** Every deterministic check the changed reachable behaviour requires has a passing terminal result. A
  surface [quality gate](../development/quality-gate-contract.md) is advisory: its verdict is recorded for the exact
  head, and each open blocking row of a `FAIL` or `BLOCKED` verdict has an owner. When no reachable behaviour changed,
  say so explicitly rather than leaving the question open.

## What Safety Means Here

A pull request is safe when two of those preconditions hold: its diff leaks nothing, and the `Quality gate` check passes
on its exact head. The `code-owner-review` rule requires a code owner's approval for every merge into `main` except a
merge by the code owner's account. That exemption follows the merging account, not the pull request's author: the sole
maintainer cannot approve their own pull request, so only the maintainer's account can merge it. Apart from that
approval, nothing else stands between a change and the trunk. A merge by the code owner's account therefore carries no
human approval, so no human reads every line before merge, and these preconditions stand in for the reviewer. The other
three are integration hygiene: they keep history linear, conversations closed, and changed surfaces exercised, and they
are not the safety claim.

This is why the repository's testing and development practices carry weight rather than ceremony. Whatever the gate does
not exercise, nothing checks. [Test-driven development](../development/test-driven-development.md), the
[specification corpus](../development/specification-maintenance.md), unit coverage, integration and end-to-end suites,
and the manual evidence the [software-quality map](../development/software-quality-enforcement.md) requires are what
give the gate something to fail on. Weakening any of them does not merely lower quality; it silently widens what this
convention is willing to call safe.

## Draft Lifecycle

Open every pull request as a draft with `gh pr create --draft`. Iterate on the branch while it stays a draft, driving
the exact-head gate green. Flip it to ready only when the work meets its done definition. Readiness is a statement that
the work is finished; it is not a merge authorization, and no precondition is satisfied by it.

## Findings and Bypass

A suspected exposure stops merge handling: contain and rotate the credential, then follow the
[data-safety convention](public-repository-data-safety.md) for history already written. A green gate, a resolved
conversation, or an earlier clean review never authorizes merging a contaminated pull request.

Never bypass a failing or pending gate, an unresolved conversation, or branch protection. A user may waive a specific
gate for a specific merge by naming it; that waiver covers nothing else, and it never covers the leak review. Repairing
a gate failure follows the [push-hook verification convention](push-hook-verification.md): fix the cause.
