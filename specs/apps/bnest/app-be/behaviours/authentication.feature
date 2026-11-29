Feature: Bnest authentication

  # Behaviour: BN-SETUP-05
  # Only a flat-primary instance with no seeded account keeps /setup open (ADR 001, section 2).
  @flat-primary @open-setup
  Scenario: Initial setup rejects a password missing a letter, number, or punctuation mark and accepts any length
    Given Bnest has not been set up yet
    When the maintainer submits all initial accounts including an administrator
    Then Bnest accepts the passwords without a character-count rule
    And Bnest rejects a password missing a letter, number, or punctuation mark

  # Behaviour: BN-HTTP-09
  # Behaviour: BN-SETUP-08
  # Only a flat-primary instance with no seeded account keeps /setup open (ADR 001, section 2).
  @flat-primary @open-setup
  Scenario: Initial setup creates the accounts once and then closes
    Given Bnest has not been set up yet
    When the maintainer submits all initial accounts including an administrator
    Then Bnest creates the accounts exactly once
    And setup and public registration are unavailable afterward

  # Behaviour: BN-SETUP-09
  # Only a flat-primary instance with no seeded account keeps /setup open (ADR 001, section 2).
  @flat-primary @open-setup
  # Exemption(e2e): the browser cannot change the identity cutover flag, which the server reads from its boot configuration and the cutover-off row needs; alternative-proof: bnest-app:test:integration / Setup opens only with cutover on and no account yet
  @e2e-exempt
  Scenario Outline: Setup opens only with cutover on and no account yet
    Given Bnest has not been set up yet
    And identity cutover is <cutover>
    When the visitor opens the setup page
    Then the setup page answers <answer>

    Examples:
      | cutover | answer         |
      | off     | not found      |
      | on      | the setup form |

  # Behaviour: BN-AUTH-04
  Scenario: Logging in never exposes the password in storage, logs, or pages
    Given an approved user account exists with an Argon2id verifier
    When the user logs in with valid credentials
    Then no plaintext password is stored, logged, or rendered

  # Behaviour: BN-AUTH-05
  Scenario: Login persists across reload and browser restart until logout or browser data clearing
    Given an approved user is logged in
    When the user reloads and reopens Bnest in the same browser
    Then the same browser remains authenticated

  # Behaviour: BN-AUTH-06
  # Behaviour: BN-HTTP-08
  Scenario: One user can use independent simultaneous browser sessions
    Given one approved user is logged in on browser A and browser B
    When the user logs out from browser A
    Then browser A must log in again
    And browser B remains authenticated

  # Behaviour: BN-AUTH-09
  Scenario: A multi-role user receives only approved capabilities
    Given an approved user has the roles "parents" and "admin"
    When Bnest authorizes that user's own data operation
    Then the operation is allowed
    And an out-of-scope administration operation is denied

  # Behaviour: BN-AUTH-10
  Scenario: One authenticated user cannot change another user's data
    Given two approved users own separate Bnest data
    When the first user attempts the second user's data operation
    Then Bnest keeps the second user's data unchanged

  # Behaviour: BN-CFG-28
  # Exemption(e2e): the exact origin cannot read server-side account records, which hold the hash settings; alternative-proof: bnest-app:test:unit / New passwords are hashed with the configured Argon2id cost
  @e2e-exempt
  Scenario: New passwords are hashed with the configured Argon2id cost
    Given the Argon2id cost settings are configured
    When a password is hashed for a new account
    Then the stored verifier is Argon2id and records the configured memory, iterations, and parallelism

  # Behaviour: BN-CFG-26
  # Exemption(e2e): a browser on the loopback HTTP origin cannot keep a Secure cookie, which only the routed HTTPS origin sets; alternative-proof: bnest-app:test:integration / The production cookie is `_bnest_identity`, secure, Lax, HttpOnly
  @e2e-exempt
  Scenario: The production cookie is `_bnest_identity`, secure, Lax, HttpOnly
    Given an approved user account exists
    When the user logs in over the routed HTTPS origin
    Then the identity cookie is "_bnest_identity" and is secure, Lax, and HttpOnly
