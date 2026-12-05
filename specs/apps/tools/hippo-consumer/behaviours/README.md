# HIPPO Consumer Behaviours

The `.feature` files in this directory form the canonical executable behaviour corpus for the root
HIPPO consumer wrapper. The production-backed
[shell adapter](../../../../../.github/scripts/test-hippo-bootstrap.sh) must bind every scenario exactly
once, reject missing or unknown scenarios, and invoke the real wrapper for each install-lock case.
The [consumer smoke workflow](../../../../../.github/workflows/hippo-consumer-smoke.yml) runs that
adapter on both supported operating systems, on every push that touches the consumer boundary and
twice daily. The pull-request gate's `hippo-bootstrap-test` entry runs it too, which catches a corpus that no longer
matches its implementations before the merge rather than after it.

## Directory Map

- [HIPPO bootstrap](hippo-bootstrap.feature) specifies installing a pinned release exactly once and
  serving it warm without transport, mapping this repository's worker settings ahead of the caller's
  own run arguments, refusing a payload whose checksum or embedded identity misses its pin and a
  host outside the published platform matrix, safe install-lock ownership and reclamation under
  contention, and the retention rules that keep one shared cache root safe for every repository
  using it. The existing concurrent-owner scenario also proves v1 queueing needs no client retry,
  while the protocol-mismatch scenario makes exit `125` a one-attempt drain-or-upgrade result.
