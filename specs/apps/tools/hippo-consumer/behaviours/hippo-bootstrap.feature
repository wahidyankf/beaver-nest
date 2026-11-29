Feature: Safe HIPPO consumer bootstrap
  The repository consumer must serialize release installation without letting stale or corrupt
  ownership records block installation forever or disrupt a live installer.

  # Behaviour: BN-BOOT-01
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario: A cold cache installs once and a warm cache needs no transport
    Given a consumer cache holding no copy of the pinned release
    When the HIPPO consumer bootstrap runs, and then runs again with transport unavailable
    Then the release is downloaded exactly once and both runs execute it

  # Behaviour: BN-CFG-25
  # Behaviour: BN-BOOT-03
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario: Repository worker settings precede the caller's run arguments
    Given a caller invoking the HIPPO consumer bootstrap with a guarded run and its own arguments
    When the bootstrap executes the pinned release
    Then every repository worker mapping arrives ahead of the caller's arguments, whose order is
      unchanged

  # Behaviour: BN-BOOT-04
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario: Tampered warm-cache payload never executes
    Given a cached executable has a wrong digest or embedded release identity
    When the HIPPO consumer bootstrap runs while release transport is unavailable
    Then it rejects the cached payload before that payload executes

  # Behaviour: BN-BOOT-04
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario Outline: A downloaded release that fails verification is refused
    Given a downloaded release fails verification because <failure>
    When the HIPPO consumer bootstrap downloads and verifies that release
    Then it exits as invalid configuration and publishes nothing to the cache, without executing the payload

    Examples:
      | failure                                                       |
      | its archive digest misses the checksum the consumer lock pins |
      | its reported identity has a duplicated or additional field    |

  # Behaviour: BN-BOOT-06
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario: Non-exact stable release version is rejected
    Given the consumer lock contains a malformed or path-shaped release version
    When the HIPPO consumer bootstrap validates the lock
    Then it exits as invalid configuration before transport or cache escape

  # Behaviour: BN-BOOT-07
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario: Unsupported platform is refused before any transport
    Given a host whose operating system or architecture is outside the published release matrix
    When the HIPPO consumer bootstrap resolves its platform
    Then it exits as invalid configuration without reading a checksum or contacting transport

  # Behaviour: BN-BOOT-08
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario Outline: A caller waits while another caller is installing
    Given another consumer is installing the pinned release, and <its state>
    When this consumer tries to install the pinned release
    Then it waits and does not take over the other consumer's install

    Examples:
      | its state                                                |
      | its process is still running and its identity is intact  |
      | its process is still running and its identity is malformed |

  # Behaviour: BN-BOOT-09
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario Outline: A caller takes over an install whose owner is gone
    Given <stale state>
    When this consumer tries to install the pinned release
    Then it takes over the abandoned install and installs the pinned release, reclaiming only positively stale state
      while fresh or live preparations remain protected

    Examples:
      | stale state                                                              |
      | the earlier install's process has ended                                  |
      | the earlier install's process number now belongs to an unrelated process |
      | an earlier consumer crashed while it was starting its install            |
      | an incomplete legacy lock left by an earlier consumer                    |
      | an orphan prepared owner record left by an earlier consumer              |

  # Behaviour: BN-BOOT-10
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario Outline: Two callers starting together download once and both run the release
    Given two consumers start against <starting state>
    When both contend for the install
    Then both execute the release from one download, a live replacement owner stays owned while the other contends,
      and no ownership record survives

    Examples:
      | starting state                                          |
      | a cache holding no copy of the pinned release           |
      | a cache left by an earlier install whose process ended  |

  # Behaviour: BN-BOOT-08
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario: A consumer never removes an install lock it did not publish
    Given a consumer's install lock has been replaced by another live owner's record
    When that consumer finishes installing and releases its lock
    Then it leaves the replacement in place rather than admitting a third installer

  # Behaviour: BN-BOOT-11
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario: Install guard storage stays bounded across release versions
    Given one consumer cache has installed several distinct pinned release versions
    When release-directory retention prunes superseded versions
    Then the cache retains exactly one install guard for the whole cache root

  # Behaviour: BN-BOOT-12
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario: Retention never deletes a release another consumer is using
    Given one consumer holds a live claim on the release it is running
    When another consumer with a different pinned version prunes superseded releases
    Then the claimed release survives and both consumers keep verified executables

  # Behaviour: BN-BOOT-12
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario: Retention never evicts a release another repository still uses
    Given more repositories share one cache root than the ranked retention budget retains
    When every repository installs and prunes against its own distinct pinned version
    Then each repository keeps its release and none of them downloads a second time

  # Behaviour: BN-BOOT-12
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario Outline: Retention reclaims releases left idle beyond its window
    Given a cache root holds release directories left untouched past the idle window
    And the host's stat command uses the <dialect> dialect
    When a consumer installs its pinned release and retention runs
    Then only the pinned release and the most recent idle fallbacks remain, because retention ranks releases by their
      real timestamps rather than by diagnostic output

    Examples:
      | dialect |
      | BSD     |
      | GNU     |

  # Behaviour: BN-BOOT-14
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario: Concurrent owners survive queued admission without client retry
    Given a shared coordination root that queues one owner while it admits another
    When two consumers submit one guarded attempt each
    Then both owners hold reservations without an exit-code retry loop

  # Behaviour: BN-BOOT-14
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario: A protocol mismatch is never retried as capacity
    Given a consumer with distinct protocol-mismatch exit 125 receives it before its child starts
    When the consumer applies the documented exit decision table
    Then it stops after one attempt and directs the operator to status and drain-or-upgrade recovery

  # Behaviour: BN-BOOT-15
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario Outline: A missing, duplicated, or malformed pin exits 125 before any transport
    Given the consumer pin is <pin state>
    When the HIPPO consumer bootstrap validates the pin
    Then it exits 125 with "<message>" and starts no download

    Examples:
      | pin state                                  | message                                                      |
      | no hippo.lock                              | hippo has no pin at hippo.lock, and an unpinned guard is not a guard |
      | a key declared twice                       | hippo lock has missing or duplicate version                  |
      | a key missing                              | hippo lock has missing or duplicate version                  |
      | an invalid commit                          | hippo lock has an invalid commit                             |
      | an invalid platform checksum               | hippo lock has an invalid checksum                           |

  # Behaviour: BN-BOOT-16
  # Behaviour: BN-DOC-03
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario Outline: A bounded wait for the install guard or lock that runs out exits 124
    Given <contention> holds the install path
    When the HIPPO consumer bootstrap waits for it
    Then it exits 124 with "<message>"

    Examples:
      | contention                                    | message                                                |
      | the shared install guard that is never granted | hippo bootstrap timed out waiting for its install guard |
      | the install lock held by a live owner          | hippo bootstrap timed out waiting for its install lock  |

  # Behaviour: BN-BOOT-17
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario Outline: A host without flock or lockf exits 125
    Given the host is <platform> without its lock tool
    When the HIPPO consumer bootstrap opens the install guard
    Then it exits 125 with "<message>" before the guard opens

    Examples:
      | platform | message                                  |
      | Linux    | hippo bootstrap requires flock on Linux  |
      | Darwin   | hippo bootstrap requires lockf on Darwin |

  # Behaviour: BN-BOOT-21
  # Exemption(e2e): shell wrappers have no application boundary; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario Outline: The worker policy comes from the checkout's own hippo.local.json, else the primary checkout's, and an explicit setting wins
    Given <policy source>
    When the HIPPO consumer bootstrap resolves its worker policy
    Then it hands the release "<policy>" as HIPPO_DEFAULT_CONFIG and always passes hippo.identity.json as HIPPO_DEFAULT_IDENTITY

    Examples:
      | policy source                                      | policy                          |
      | a hippo.local.json beside the wrapper              | the checkout's hippo.local.json |
      | none beside the wrapper but one in the primary checkout | the primary checkout's hippo.local.json |
      | neither exists                                     | the default path with no policy read |
      | HIPPO_DEFAULT_CONFIG set by the caller             | the caller's HIPPO_DEFAULT_CONFIG |
      | any checkout                                       | hippo.identity.json as HIPPO_DEFAULT_IDENTITY |

  # Behaviour: BN-CFG-24
  # Exemption(e2e): this tool has no browser or server boundary above the wrapper itself; alternative-proof: .github/scripts/test-hippo-bootstrap.sh
  @e2e-exempt
  Scenario: The wrapper hands the release the repository's local resource policy
    Given a checkout whose hippo.local.json declares the light, standard and heavy tiers
    When the HIPPO consumer bootstrap hands the policy to the pinned release
    Then each tier's CPU and memory bounds nest inside the machine ceiling
