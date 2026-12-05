# RHINO Consumer Behaviours

The `.feature` files in this directory form the canonical executable behaviour corpus for the root
RHINO consumer wrapper. The production-backed
[shell adapter](../../../../../.github/scripts/test-rhino-bootstrap.sh) must bind every scenario exactly
once, reject missing or unknown scenarios, and invoke the real wrapper for each install-lock case.
No local hook runs it; the pull-request gate's `test-integration` entry runs it through
`rhino-consumer:test:integration` , which catches a corpus that no longer matches its implementation before the merge
rather than after it.

## Directory Map

- [FERRET bootstrap](ferret-bootstrap.feature) specifies installing and verifying the pinned FERRET release,
  dispatching through `./ferret`, and refusing unpinned fallbacks, failed installs, and malformed pins.
- [RHINO bootstrap](rhino-bootstrap.feature) specifies installing a pinned release exactly once and
  serving it warm without transport, passing the caller's argument vector through untouched,
  refusing a payload whose checksum or embedded identity misses its pin and a host outside the
  published platform matrix, safe install-lock ownership and reclamation under contention, the
  retention rules that keep one shared cache root safe for every repository using it, and the
  isolation that keeps this wrapper and the HIPPO wrapper out of each other's state.
- [Repository gates](repository_gates.feature) specifies the test:repo and test:integration surfaces, the pre-push
  and pull-request gate routing, the scheduled gates, Conventional Commits, and behaviour coverage.
