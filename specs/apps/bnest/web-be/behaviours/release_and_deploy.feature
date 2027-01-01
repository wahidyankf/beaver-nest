Feature: Bnest release and deploy

  Rule: The release run builds an immutable artifact and reports one JSON result

  # Behaviour: BN-REL-01
  # Behaviour: BN-DOC-04
  # A real run needs host state no integration boundary provides; the scenario
  # carries an integration reference to its model execution below, and the
  # release:test suite is the executable proof.
  # Exemption(e2e): E2E runs inside the gate manifest and cannot run the release that runs it; alternative-proof: release:test / release:run builds an immutable artifact, promotes it, and prints one JSON result
  @e2e-exempt
  Scenario: release:run builds an immutable artifact, promotes it, and prints one JSON result
    Given a release host records its calls
    When release:run runs for the revision
    Then the recorded call order is "preflight gates build migration prepare promote routed drain converge"
    And the printed line is one JSON result with outcome "passed"

  # Behaviour: BN-REL-22
  # Exemption(e2e): the target's command line is configuration that no running stack exposes; alternative-proof: release:test / release:run never admits itself to HIPPO
  @e2e-exempt
  # Exemption(integration): the check reads the committed target definition; alternative-proof: release:test / release:run never admits itself to HIPPO
  @integration-exempt
  Scenario: release:run never admits itself to HIPPO
    Given the bnest-web target "release:run" is declared
    When the release target command is read
    Then its command runs "node tools/release.mjs" and names no HIPPO admission

  # Behaviour: BN-REL-02
  # Behaviour: BN-DOC-04
  # The queued and deferred rows need host state no integration boundary
  # provides; the scenario carries an integration reference to its model
  # execution below, and the failed row is also proven by a child process.
  # Exemption(e2e): the release runs the E2E gate and cannot be run from inside it; alternative-proof: release:test / release exits 0 for passed, queued, and deferred and 1 for every other outcome
  @e2e-exempt
  Scenario Outline: release exits 0 for passed, queued, and deferred and 1 for every other outcome
    Given a release host throws "<category>" with outcome "<outcome>"
    When release:run runs for the revision
    Then the printed JSON carries outcome "<outcome>" and the exit status is <status>

    Examples:
      | category    | outcome     | status |
      | (none)      | passed      | 0      |
      | concurrency | queued      | 0      |
      | capacity    | deferred    | 0      |
      | preflight   | failed      | 1      |
      | concurrency | rolled-back | 1      |

  Rule: Release refuses the removed --mode flag

  # Behaviour: BN-REL-03
  # Behaviour: BN-REL-04
  # The mode check runs before any host exists; the release unit suite runs the real command.
  # Exemption(e2e): the mode check runs below every public boundary; alternative-proof: release:test / release:run fails closed when --mode is passed at all, with an error naming its removal
  @e2e-exempt
  Scenario: release:run fails closed when --mode is passed at all, with an error naming its removal
    Given the release arguments are "--mode experience --revision 0123456789abcdef0123456789abcdef01234567"
    When release:run parses its arguments
    Then it exits with a non-zero status and its stderr says "The --mode flag was removed with the family-chat release stages; run release:run without --mode"
    And no host is created

  Rule: Artifact steps run one step each against the immutable artifact

  # Behaviour: BN-REL-06
  # The build row needs a full application build no test boundary performs; the
  # migrate and converge rows are proven by child processes against a fake
  # artifact binary.
  # Exemption(e2e): production artifact steps run on the host; alternative-proof: release:test / release:build, release:migrate, and release:converge each run one step against the immutable artifact
  @e2e-exempt
  Scenario Outline: release:build, release:migrate, and release:converge each run one step against the immutable artifact
    Given the release artifact for "0123456789abcdef0123456789abcdef01234567" is "<artifact>" and the worktree is "<worktree>"
    When the "<command>" command runs with its doubles
    Then it records "<calls>" and prints "<prints>"
    And a failure reports "<failure>"

    Examples:
      | command          | artifact | worktree        | calls                                               | prints                                   | failure                                                      |
      | release:build    | missing  | isolated        | pnpm install, mix release steps, copy artifact            | 0123456789abcdef0123456789abcdef01234567 | none                                                         |
      | release:build    | present  | isolated        | (none)                                              | (none)                                   | Release 0123456789abcdef0123456789abcdef01234567 already exists; refuse to overwrite an immutable artifact. |
      | release:build    | missing  | inside checkout | (none)                                              | (none)                                   | BNEST_DEPLOY_WORKTREE must be an isolated Git worktree.      |
      | release:migrate  | present  | (none)          | migration eval with the production environment      | (none)                                   | none                                                         |
      | release:migrate  | missing  | (none)          | (none)                                              | (none)                                   | Release 0123456789abcdef0123456789abcdef01234567 does not exist. |
      | release:converge | present  | (none)          | converge eval with the production environment       | (none)                                   | none                                                         |
      | release:converge | missing  | (none)          | (none)                                              | (none)                                   | Release 0123456789abcdef0123456789abcdef01234567 does not exist. |

  # Behaviour: BN-REL-05
  # Exemption(e2e): the audit reads the artifact that release:build writes on the release host, which the E2E gate cannot build without running the release that runs it; alternative-proof: bnest-app:test:unit / release refuses a built artifact that carries test-only code
  @e2e-exempt
  Scenario: release refuses a built artifact that carries test-only code
    Given a built release artifact carries a test-only module
    When release:run runs for the revision
    Then the printed JSON carries outcome "failed" and the exit status is 1
    And the recorded call order is "preflight gates build"
    And the refusal names the test-only module

  Rule: Slot commands take a blue or green slot and promote through Caddy

  # Behaviour: BN-REL-07
  # Exemption(e2e): the slot commands need real service units on the host; alternative-proof: bnest-web:test:integration / deploy:prepare and deploy:promote take a blue or green slot
  @e2e-exempt
  Scenario Outline: deploy:prepare and deploy:promote take a blue or green slot
    Given the deploy command "<command>" is invoked with "<args>" against "<state>"
    When the slot command runs with its doubles
    Then it records "<calls>" and refuses "<refusal>"

    Examples:
      | command        | args                                                   | state                     | calls                                                        | refusal                                            |
      | deploy:prepare  | --slot blue --revision 0123456789abcdef0123456789abcdef01234567 | fresh                     | install service, await ready, write metadata                 | none                                               |
      | deploy:prepare  | --slot green --revision 0123456789abcdef0123456789abcdef01234567 | fresh                     | install service, await ready, write metadata                 | none                                               |
      | deploy:prepare  | --slot teal --revision 0123456789abcdef0123456789abcdef01234567 | fresh                     | (none)                                                       | --slot must be blue or green.                      |
      | deploy:prepare  | --slot blue                                            | fresh                     | (none)                                                       | --revision is required; run release:build first.   |
      | deploy:prepare  | (no arguments)                                         | fresh                     | (none)                                                       | --slot must be blue or green.                      |
      | deploy:promote  | --slot green                                           | blue active, green ready  | write Caddyfile, validate, reload, write state, print status | none                                               |
      | deploy:promote  | --slot blue                                            | blue active, green ready  | (none)                                                       | blue is already active.                            |
      | deploy:promote  | --slot green                                           | blue active, green missing | (none)                                                      | green has not been prepared.                       |
      | deploy:promote  | --slot teal                                            | blue active, green ready  | (none)                                                       | --slot must be blue or green.                      |
      | deploy:promote  | --slot blue                                            | fresh                     | (none)                                                       | blue has not been prepared.                        |

  # Behaviour: BN-REL-08
  # The timeout row needs 60 seconds of wall time no test boundary shortens;
  # the ready row is proven by a child process with a curl double.
  # Exemption(e2e): production slot ports are host state; alternative-proof: release:test / Promotion waits up to 60 seconds for the slot to report its revision
  @e2e-exempt
  Scenario Outline: Promotion waits up to 60 seconds for the slot to report its revision
    Given the "<slot>" slot reports "<report>"
    When the readiness wait runs with its doubles
    Then it ends with "<ending>"

    Examples:
      | slot  | report               | ending                                              |
      | blue  | the revision at once | ready                                               |
      | green | another revision     | green did not become ready within 60 seconds.       |

  # Behaviour: BN-REL-09
  # Exemption(e2e): rollback drives real Caddy and slot services; alternative-proof: bnest-web:test:integration / deploy:rollback returns traffic to the previous slot or refuses
  @e2e-exempt
  Scenario Outline: deploy:rollback returns traffic to the previous slot or refuses
    Given the previous slot is "<previous>"
    When rollback runs with its doubles
    Then it activates "<active>" or refuses "<refusal>"

    Examples:
      | previous | active | refusal                                          |
      | blue     | blue   | none                                             |
      | (none)   | (none) | No previous slot is available for rollback.      |

  # Behaviour: BN-REL-10
  # Exemption(e2e): retiring a real user service needs the host's service manager; alternative-proof: bnest-web:test:integration / deploy:retire stops a slot through the platform service adapter and refuses the active slot
  @e2e-exempt
  Scenario Outline: deploy:retire stops a slot through the platform service adapter and refuses the active slot
    Given the platform is "<platform>" and the active slot is "<active>"
    When retire runs for "<slot>" with its doubles
    Then it stops "<stopped>" or refuses "<refusal>"

    Examples:
      | platform | active | slot  | stopped                                 | refusal                              |
      | linux    | blue   | green | green through systemctl --user disable --now | none                            |
      | darwin   | blue   | green | green through launchctl bootout         | none                                 |
      | linux    | blue   | blue  | (none)                                  | Refuse to retire the active slot.    |

  Rule: The deployment dispatcher and its configuration refuse bad input

  # Behaviour: BN-REL-11
  # Exemption(e2e): the dispatcher runs below every public boundary; alternative-proof: bnest-web:test:integration / A missing revision or an unknown deployment command is refused
  @e2e-exempt
  Scenario Outline: A missing revision or an unknown deployment command is refused
    Given the deployment arguments are "<args>"
    When the dispatcher runs with its doubles
    Then it refuses "<message>" on stderr with exit 1 and no side effect

    Examples:
      | args                        | message                                            |
      | deploy:prepare --slot blue   | --revision is required; run release:build first.   |
      | release:migrate             | --revision is required; run release:build first.   |
      | release:converge            | --revision is required; run release:build first.   |
      | deploy:unknown              | Unknown deployment command: deploy:unknown        |
      | (no arguments)              | Unknown deployment command: (missing)              |

  # Behaviour: BN-REL-12
  # Exemption(e2e): operator configuration is checked below every public boundary; alternative-proof: bnest-web:test:integration / A deploy root inside the repository or a production origin that is not a bare HTTPS origin is refused
  @e2e-exempt
  Scenario Outline: A deploy root inside the repository or a production origin that is not a bare HTTPS origin is refused
    Given the deploy root is "<root>" and the production origin is "<origin>"
    When the deployment configuration is checked
    Then it refuses "<message>"
    And release:run reports outcome "failed" with errorCategory "configuration"

    Examples:
      | root              | origin                            | message                                                              |
      | inside checkout   | https://service.example           | BNEST_DEPLOY_ROOT must be outside the repository working tree.       |
      | (missing)         | https://service.example           | BNEST_DEPLOY_ROOT must point to machine-local deployment state.      |
      | /tmp/bnest-deploy | (missing)                         | BNEST_PRODUCTION_ORIGIN must identify the routed HTTPS origin.       |
      | /tmp/bnest-deploy | http://service.example            | Production origin must be a bare HTTPS origin                        |
      | /tmp/bnest-deploy | https://service.example/path      | Production origin must be a bare HTTPS origin                        |
      | /tmp/bnest-deploy | https://user@service.example      | Production origin must be a bare HTTPS origin                        |
      | /tmp/bnest-deploy | https://service.example/?query=1  | Production origin must be a bare HTTPS origin                        |
      | /tmp/bnest-deploy | https://service.example/#fragment | Production origin must be a bare HTTPS origin                        |

  Rule: The release builds in a detached worktree the platform service owns

  # Behaviour: BN-REL-13
  # Exemption(e2e): the release host's checkout is host state; alternative-proof: bnest-web:test:integration / The release builds in a detached worktree and removes it afterwards, also when the build fails
  @e2e-exempt
  Scenario: The release builds in a detached worktree and removes it afterwards, also when the build fails
    Given a release build records its run calls
    When the build succeeds and when the build throws
    Then both runs add and remove the same detached worktree and the checkout is unchanged

  # Behaviour: BN-REL-19
  # A revision from before the rename keeps its source under apps/bnest-app, so a rollback to it needs
  # the release to read the folder that the built worktree carries, not the folder of the current checkout.
  # Exemption(e2e): the build needs a detached Git worktree and host toolchains; alternative-proof: release:test / Build uses the source folder it carries
  @e2e-exempt
  Scenario Outline: Build uses the source folder it carries
    Given a detached worktree of the built revision carries "<carries>" and no other source folder
    When the release build runs in that worktree
    Then the build runs from "<carries>" in that worktree

    Examples:
      | revision          | carries        |
      | after the rename  | apps/bnest-web |
      | before the rename | apps/bnest-app |

  # Behaviour: BN-REL-20
  # Exemption(e2e): the build needs a detached Git worktree and host toolchains; alternative-proof: release:test / Refuse a revision with no source folder
  @e2e-exempt
  Scenario: Refuse a revision with no source folder
    Given a detached worktree of the built revision carries neither "apps/bnest-web" nor "apps/bnest-app"
    When the release build runs in that worktree
    Then the release stops with "Built revision has neither apps/bnest-web nor apps/bnest-app; the release refuses to build." and runs no build step

  # Behaviour: BN-REL-21
  # Exemption(e2e): the build needs a detached Git worktree and host toolchains; alternative-proof: release:test / Both folders build from apps/bnest-web
  @e2e-exempt
  Scenario: Both folders build from apps/bnest-web
    Given a detached worktree of the built revision carries "apps/bnest-web" and "apps/bnest-app"
    When the release build runs in that worktree
    Then the build runs from "apps/bnest-web" in that worktree

  # Behaviour: BN-REL-15
  # The other platforms cannot be observed from this host without injecting
  # code; the host's own platform row is bound below at integration.
  # Exemption(e2e): the platform check runs below every public boundary; alternative-proof: release:test / The release tool picks the service manager for the platform and stops on any other platform
  @e2e-exempt
  Scenario Outline: The release tool picks the service manager for the platform and stops on any other platform
    Given the platform is "<platform>"
    When the service adapter is picked
    Then it uses "<adapter>" or stops with "<message>"

    Examples:
      | platform | adapter | message                                                                                                                |
      | darwin   | launchd | none                                                                                                                   |
      | linux    | systemd | none                                                                                                                   |
      | win32    | (none)  | unsupported platform \"win32\": the release tool supports darwin (launchd) and linux (systemd) only.                   |
      | freebsd  | (none)  | unsupported platform \"freebsd\": the release tool supports darwin (launchd) and linux (systemd) only.                 |

  Rule: The proxy commands install Caddy and report the routed slot

  # Behaviour: BN-CLI-05
  # The proxy:install row: installing the Caddy service writes
  # host state through the platform service manager and needs the real Caddy
  # binary, so no test boundary can run it; the unit suite below is the
  # executable proof.
  # Exemption(integration): proxy:install installs a system service through the platform service manager and needs the real Caddy binary, so no test boundary can run it; alternative-proof: bnest-app:test:unit / proxy:install writes a validated Caddy configuration for the active slot and installs its service
  @integration-exempt
  # Exemption(e2e): proxy:install installs a system service on the host and needs the real Caddy binary (spawnSync caddy ENOENT in CI); alternative-proof: bnest-app:test:unit / proxy:install writes a validated Caddy configuration for the active slot and installs its service
  @e2e-exempt
  Scenario: proxy:install writes a validated Caddy configuration for the active slot and installs its service
    Given the deployment state routes the "blue" slot
    When proxy:install runs with its doubles
    Then it writes the Caddy configuration for the active slot, validates it, and installs its service
    And it leaves "Caddy is managed at 127.0.0.1:4100 for blue." on standard output

  # Behaviour: BN-CLI-05
  # The proxy:status row: the E2E suites drive browser journeys
  # against leased ports and cannot observe the loopback proxy probe; the
  # integration suite runs the real command below.
  # Exemption(e2e): the E2E suites drive browser journeys against leased ports and cannot observe the loopback proxy probe; alternative-proof: bnest-web:test:integration / proxy:status prints the routed slot and revision and exits 1 when Caddy is not ready
  @e2e-exempt
  Scenario: proxy:status prints the routed slot and revision and exits 1 when Caddy is not ready
    Given the deployment state routes the "green" slot at the revision
    When proxy:status runs against a silent Caddy port
    Then it prints the routed slot and revision with caddyReady false and exits 1
