# End-to-End Testing

Use end-to-end tests sparingly: they are slower and costlier than narrower tests, and cover only behaviour across real
integration boundaries.

Authenticated journeys must follow the [test-identity standard](test-identities.md): `test-user-` usernames, isolated
runtime roots and browser profiles, one [test instance](test-identities/001-test-instances.md) per scenario, and exact
validated cleanup after each run.

Every automated or AI-operated Playwright run must close every page, tab, and browser context it created through
guaranteed cleanup that also runs after failure. Before completion, inspect controlled tabs and close test or navigation
tabs; retain only a tab explicitly requested as a handoff or deliverable. Never close unrelated user-owned tabs. Cleanup
failure fails the run. Formal plans using Playwright must include a `delivery.md` task for this cleanup and its proof.

## Development Runs

- Run `test:e2e` only when a change can affect a covered end-to-end journey.
- Select the smallest set of cases that reasonably covers the affected behaviour. Pass supported paths, line numbers, or
  title filters through the canonical Nx target.
- Configure the browser base URL with the exact application origin, including hostname and port. A loopback alias such
  as `127.0.0.1` is not interchangeable with `localhost` when the application validates WebSocket origins; fail on
  origin or LiveView connection errors instead of accepting HTTP-only success.
- Before filling, clicking, or asserting a LiveView-owned element, wait for its root to reach the connected state.
  Initial HTTP visibility is not readiness: the first LiveView patch may replace pre-connection form input and make a
  test submit different data from what it filled.
- Parallel projects or workers may share one marked run root only when each has distinct synthetic identities and
  user-owned paths. Assertions must observe records owned by the current test identity, never aggregate shared-run
  counts or paths that another worker can change.
- Send the [testing-control](test-identities.md#testing-control) secret only through Node `fetch`, never a Playwright
  request context, so traces never capture it.
- Expand the selection only for shared behaviour, broad impact, or unresolved uncertainty.
- Do not run unrelated cases merely because they are available, and never include `test:e2e` in `test:quick`,
  pre-commit, or pre-push.

## Changed UI Accessibility

For rendered-UI changes, audit affected routes, states, layouts, and themes. Check the accessibility tree, controls,
keyboard/focus, non-color cues, narrow reflow, and contrast; run Lighthouse when available. Functional E2E success does
not waive a finding.

After automation, manually inspect every affected rendered state in a browser at the exact served origin and each
supported viewport class. Exercise the changed interaction and confirm layout, content, focus, and responsive behaviour.
Code inspection, inferred CSS behaviour, test results, and design assets are supporting evidence, never substitutes for
this rendered check. Record the route, state, viewport class, and pass/fail without private values.

For a scrollable conversation view, prove in a real browser at the exact served origin on a phone viewport that the
view scrolls to its newest content with the composer visible; class-presence assertions never satisfy this proof.
Attach before-and-after renders captured at the exact affected viewport to the delivery record of every UI fix; a
record without both renders is incomplete.

Do not expand this into a full-site audit.

For example:

```sh
npm exec -- nx run -p bnest-app-fe-e2e -t test:e2e -- --project chromium --grep "A visitor opens a fresh chat"
```

## In-Flight Async Actions

When a user action depends on async work the user can see, such as an upload, a save, or another in-flight operation,
the product must wait for that work to settle before it acts or refuses. A still-pending operation the user can see is
never by itself a reason to refuse.

Wait with a bound, so an offline device never hangs. When the wait fails or times out, show one clear remedy and keep
the user's draft or work for retry or removal. Operations with no user-visible pending state are outside this rule.

Behaviour tests for such flows must include a deterministic in-flight case: hold the server response, act inside the
window as an impatient user would, and assert the end state. A suite that only waits for the response before acting
passes over the real product race and proves nothing about it.

## Layout Invariants

Assert layout invariants (touch-target size, horizontal overflow, scroll-area budget on short viewports) with geometry
tests at fixed viewports through the shared helpers; manual inspection alone is not enough. Persistent chrome (an
onscreen header) must stay compact: one row where the design is single-row, sized to its content, never clamped to a
fixed height, and never truncating, clipping, or overlapping content.

Also run each geometry check with a wide font (added letter-spacing or a wide fallback face) and assert the control
keeps its height, because text width differs between machines.

Prove chrome compactness in a browser at narrow phone (320px), phone (390px), and desktop viewports, in every
persistent state (notifications off and on): the chrome fits its content (`scrollHeight` within `clientHeight`), the
title shows whole (`scrollWidth` within `clientWidth`), and content below starts below the chrome. Local fonts run
narrow and can hide truncation.

**Enforcement: covered.** The Family Chat compact-header scenarios fail on each violation through the
`test-integration` pull-request gate.

**Enforcement: gated.** Intent: each geometry suite proves a wide-font case; pending `swe-developer` work.

## Full Suite

The complete suites run in the [scheduled quality-gates workflow](../../.github/workflows/scheduled-quality-gates.yml)
every day at 06:00 and 18:00 in `Asia/Jakarta` (WIB). Each scheduled job runs one complete, unfiltered E2E target; the
frontend job runs one leg per browser project. Integration runs on every pull request instead. ExBdd runs its own
unit, integration, and engine coverage aggregate in its own repository. Manual dispatch supports exceptional broad
validation or recovery, but routine development must use affected cases.

Keep the scheduled workflow pointed at the canonical `test:e2e` Nx target without case filters; a `--project` choice is
no filter. Treat a scheduled failure as a real quality-gate failure: reproduce it, identify the root cause, fix the
earliest responsible layer, and rerun the relevant verification without weakening or bypassing the test.
