Feature: Bnest scheduled backups

  Background:
    Given an approved user is logged in

  # Behaviour: BN-BACKUP-01
  Scenario: A daily backup with no saved folder is written to the repository backup folder
    Given no backup override exists
    When the daily backup runs
    Then the backup and its receipt appear in the ignored repository folder and the receipt holds no private path

  # Behaviour: BN-BACKUP-02
  # Behaviour: BN-BACKUP-20
  Scenario: Saving a backup folder confirms the save and queues one first check, however often it is submitted
    Given an administrator opened schedules and backups
    When the administrator saves a safe backup override
    Then the page shows the saved confirmation, shows the folder when reopened, and one first verification runs for a double submit
    And Bnest stores the private backup configuration atomically
    And Bnest creates one idempotent setup claim for that destination

  # Behaviour: BN-ADMIN-03
  # Behaviour: BN-BACKUP-03
  # Exemption(e2e): the browser and HTTP client cannot restart the Bnest server process, which the When needs; alternative-proof: bnest-app:test:integration / A saved daily schedule survives a restart
  @e2e-exempt
  Scenario: A saved daily schedule survives a restart
    Given the administrator saved an enabled daily WIB schedule
    When the scheduler restarts before the schedule is due
    Then the schedules page shows the schedule enabled with the same next run time after Bnest restarts
    And the schedule remains enabled in SQLite
    And the same future UTC slot remains due

  # Behaviour: BN-BACKUP-04
  # Exemption(e2e): the browser and HTTP client cannot stop the Bnest server across missed daily slots and start it again; alternative-proof: bnest-app:test:integration / After downtime only one catch-up backup runs
  @e2e-exempt
  Scenario: After downtime only one catch-up backup runs
    Given the scheduler missed more than one daily slot
    When Bnest starts after missing several daily backups
    Then exactly one backup run is recorded and the next run shows tomorrow's time
    And only the latest eligible slot is claimed

  # Behaviour: BN-BACKUP-06
  # Exemption(e2e): the browser and HTTP client cannot start two coordinators that race for one SQLite claim, or read the attempts they persist; alternative-proof: bnest-app:test:integration / Claim a slot once and recover
  @e2e-exempt
  Scenario: Claim a slot once and recover
    Given two coordinators observe the same slot and an attempt may lose its lease
    When both coordinators reconcile
    Then SQLite accepts one claim and backup tasks do not overlap
    And transient failure receives at most three persisted attempts

  # Behaviour: BN-BACKUP-09
  # Exemption(e2e): coordinator dispatch and ledger updates are internal same-machine boundaries; alternative-proof: bnest-app:test:integration / Reuse one scheduler across contexts
  @e2e-exempt
  Scenario: Reuse one scheduler across contexts
    Given a second allowlisted family handler is persisted
    When its daily slot becomes due
    Then the shared coordinator and supervisor execute it
    And the shared ledger and contextual inventory record it

  # Behaviour: BN-BACKUP-19
  # Exemption(e2e): coordinator dispatch and its handler registry are internal same-machine boundaries that a browser cannot reach; alternative-proof: bnest-app:test:unit / The scheduler runs only the handler registered for a schedule
  @e2e-exempt
  Scenario: The scheduler runs only registered handlers
    Given a daily family schedule names a handler that no one registered
    When its daily slot becomes due
    Then the scheduler records the run as an unknown handler and no verified run exists

  # Behaviour: BN-BACKUP-09
  # Exemption(e2e): the browser and HTTP client cannot set a schedule's expiry policy or drive the coordinator's claim and retry loop; alternative-proof: bnest-app:test:integration / Expire schedules deterministically
  @e2e-exempt
  Scenario: Expire schedules deterministically
    Given schedules use never absolute and occurrence expiration policies
    When the coordinator reconciles claims and retries
    Then expiry blocks only ineligible future claims
    And retries do not consume occurrences or suppress the final occurrence

  # Behaviour: BN-BACKUP-05
  # Exemption(e2e): the scheduled backup handler runs inside the Bnest server on a daily claim, which a browser and HTTP client cannot start; alternative-proof: bnest-app:test:integration / A scheduled backup produces a verified snapshot of the live database
  @e2e-exempt
  Scenario: A scheduled backup produces a verified snapshot of the live database
    Given a production backup claim is accepted
    When the backup handler runs
    Then a backup file with its receipt appears and the run shows verified
    And only configured authoritative SQLite is snapshotted with VACUUM INTO
    And the candidate passes independent integrity and logical proof

  Rule: Reconciliation reports a verified run whose artifact is absent or changed

    # Behaviour: BN-BACKUP-10
    # Exemption(e2e): reconciliation reads the ledger and the destination below every public application boundary; alternative-proof: bnest-app:test:integration / A verified run without its artifact is reported missing
    @e2e-exempt
    Scenario: A verified run without its artifact is reported missing
      Given an isolated ledger of 3 verified runs on consecutive WIB dates from "2030-05-14"
      And the destination holds the artifact and receipt of every run
      And the artifact and receipt of "2030-05-16" are absent
      When reconciliation runs
      Then it reports the run of "2030-05-16" as missing with its artifact basename
      And it reports the runs of "2030-05-14" and "2030-05-15" as present

  Rule: The reconcile task checks only the retained backups and changes no file

    # Exemption(e2e): the browser and HTTP client cannot seed an eight-night ledger in the server's run store, which the Given needs; alternative-proof: bnest-app:test:integration / The reconcile task ignores a backup older than the seven retained days
    @e2e-exempt
    Scenario: The reconcile task ignores a backup older than the seven retained days
      Given an isolated ledger of 8 verified runs on consecutive WIB dates from "2030-05-11"
      And the destination holds the artifact and receipt of every run
      And the artifact and receipt of "2030-05-11" are absent because retention removed them
      When the reconcile task runs
      Then it exits 0 and says all 7 retained backups are present

    # Exemption(e2e): the browser and HTTP client cannot write a second verified run for one WIB date into the server's run store; alternative-proof: bnest-app:test:integration / The reconcile task expects only the newest backup of each day
    @e2e-exempt
    Scenario: The reconcile task expects only the newest backup of each day
      Given an isolated ledger of 3 verified runs on consecutive WIB dates from "2030-05-14"
      And the destination holds the artifact and receipt of every run
      And the ledger holds an older verified run on "2030-05-15" whose artifact and receipt are absent
      When the reconcile task runs
      Then it exits 0 and does not flag the older backup of "2030-05-15" whose files are gone
      And it reports the newer run of "2030-05-15" as present

    # Behaviour: BN-BACKUP-10
    # Exemption(e2e): the browser and HTTP client cannot read the destination's file bytes before and after the Mix task runs; alternative-proof: bnest-app:test:integration / The reconcile task changes no backup file
    @e2e-exempt
    Scenario: The reconcile task changes no backup file
      Given an isolated ledger of 3 verified runs on consecutive WIB dates from "2030-05-14"
      And the destination holds the artifact and receipt of every run
      And the artifact and receipt of "2030-05-16" are absent
      And an unknown file sits in the destination
      When the reconcile task runs
      Then the destination listing and every file's bytes are unchanged
      And the ledger rows are unchanged

  Rule: The reconcile report states each result in one fixed wording

    # Behaviour: BN-BACKUP-11
    # Behaviour: BN-CLI-06
    # Exemption(e2e): the browser and HTTP client cannot run the reconcile Mix task or read the lines it prints; alternative-proof: bnest-app:test:integration / The report counts the backups that need attention
    @e2e-exempt
    Scenario Outline: The report counts the backups that need attention
      Given an isolated ledger of 7 verified runs on consecutive WIB dates from "2030-05-12"
      And the destination holds the artifact and receipt of every run
      And the damaged runs are "<damaged runs>"
      When the reconcile task runs
      Then the report's first line is "<first line>"
      And the report's problem lines are "<problem lines>"

      Examples:
        | damaged runs                                     | first line                                            | problem lines                                      |
        | 2030-05-14 file missing; 2030-05-16 file changed | Backup files: 2 of 7 retained backups need attention  | 2030-05-14: file missing; 2030-05-16: file changed |
        | 2030-05-14 file missing                          | Backup files: 1 of 7 retained backups needs attention | 2030-05-14: file missing                           |

  Rule: The report and the log line disclose no private value

    # Behaviour: BN-BACKUP-11
    # Exemption(e2e): the browser and HTTP client cannot read the reconcile Mix task's printed report or the post-run log line on the host; alternative-proof: bnest-app:test:integration / The report and the log line carry no private value
    @e2e-exempt
    Scenario: The report and the log line carry no private value
      Given an isolated ledger of 3 verified runs on consecutive WIB dates from "2030-05-14"
      And the destination holds the artifact and receipt of every run
      And the artifact and receipt of "2030-05-16" are absent
      When the reconcile task's printed report and the post-run log line are read
      Then neither contains a filesystem path, a digest, a destination identifier or a run ID

  Rule: A reconciliation that fails never fails the backup

    # Behaviour: BN-BACKUP-12
    # Exemption(e2e): the browser and HTTP client cannot make the post-run reconciliation of a scheduled run raise inside the Bnest server; alternative-proof: bnest-app:test:integration / A reconciliation that raises leaves the backup verified
    @e2e-exempt
    Scenario: A reconciliation that raises leaves the backup verified
      Given a scheduled backup in an isolated destination whose post-run reconciliation raises
      When the scheduled run completes
      Then the run is recorded verified and its artifact and receipt exist
      And one path-free error line states that reconciliation failed

  Rule: The reconcile task's exit status follows its report

    # Behaviour: BN-CLI-08
    # Behaviour: BN-BACKUP-11
    # Exemption(e2e): the browser and HTTP client cannot run the reconcile Mix task or read its exit status and printed report; alternative-proof: bnest-app:test:integration / The task exits non-zero and names a <state> backup
    @e2e-exempt
    Scenario Outline: The task exits non-zero and names a <state> backup
      Given an isolated ledger of <runs> verified runs on consecutive WIB dates from "2030-05-14"
      And the destination holds the artifact and receipt of every run
      And <damage>
      When the reconcile task runs
      Then it exits non-zero
      And the report names the date "<date>" and the state file <state>
      And every other run of the ledger is reported present
      And the report contains no path, digest, destination identifier or run ID

      Examples:
        | runs | state   | date       | damage                                                                 |
        | 3    | missing | 2030-05-16 | the artifact and receipt of "2030-05-16" are absent                     |
        | 2    | changed | 2030-05-15 | the artifact of "2030-05-15" has a different digest from the ledger    |

    # Behaviour: BN-CLI-07
    # Behaviour: BN-CLI-06
    # Exemption(e2e): the browser and HTTP client cannot run the reconcile Mix task or read its exit status and printed summary; alternative-proof: bnest-app:test:integration / The task exits zero only when every expected run is present
    @e2e-exempt
    Scenario: The task exits zero only when every expected run is present
      Given an isolated ledger of 3 verified runs on consecutive WIB dates from "2030-05-14"
      And the destination holds the artifact and receipt of every run
      When the reconcile task runs
      Then it exits 0 and prints the summary line stating that all retained backups are present
      And the report's first line is "Backup files: all 3 retained backups are present"
      And it prints no per-date line

    # Behaviour: BN-CLI-09
    # Exemption(e2e): the browser and HTTP client cannot make the server's ledger unreadable or run the reconcile Mix task; alternative-proof: bnest-app:test:integration / The task exits non-zero when the ledger is unreadable
    @e2e-exempt
    Scenario: The task exits non-zero when the ledger is unreadable
      Given an isolated destination and a ledger that cannot be read
      When the reconcile task runs
      Then it exits non-zero
      And the report's first line is "Backup files: could not be checked. Run mix bnest.backup.reconcile on the host."
      And the report states a path-free reason
      And the report has no problem line
      And the report contains no path, digest, destination identifier or run ID

    # Exemption(e2e): the browser and HTTP client cannot empty the server's run ledger or run the reconcile Mix task; alternative-proof: bnest-app:test:integration / The task does not report an empty ledger as present
    @e2e-exempt
    Scenario: The task does not report an empty ledger as present
      Given an isolated destination and a ledger holding no verified backup run
      When the reconcile task runs
      Then the report's first line is "Backup files: no verified backup to check yet"
      And it prints that there is no verified backup to check yet
      And it prints no date as present and does not state that backups are present
      And it exits non-zero
      And the report has no problem line

  Rule: The reconcile task takes no argument

    # Behaviour: BN-CLI-10
    # Exemption(e2e): the browser and HTTP client cannot run the reconcile Mix task, which only the operator runs on the host; alternative-proof: bnest-app:test:integration / The reconcile task refuses any argument with its usage line
    @e2e-exempt
    Scenario: The reconcile task refuses any argument with its usage line
      When the reconcile task is run with an argument
      Then it stops with the usage line "usage: mix bnest.backup.reconcile"
      And it reads no configuration, database or scheduler

  Rule: Receipts and artifacts that retention does not own never influence it

    # Behaviour: BN-BACKUP-07
    # Behaviour: BN-BACKUP-08
    # Exemption(e2e): the browser and HTTP client cannot place foreign receipts and malformed files in the destination or run retention; alternative-proof: bnest-app:test:integration / Foreign receipts and unreceipted files are never removed or counted
    @e2e-exempt
    Scenario: Foreign receipts and unreceipted files are never removed or counted
      Given a destination holding owned pairs for eight WIB dates
      And receipts bearing another destination identifier, unreceipted artifacts and a malformed receipt
      When a new backup becomes verified and retention runs
      Then exactly the owned pairs outside the seven latest dates are removed
      And Bnest keeps one newest owned pair for each retained WIB date
      And every foreign receipt, unreceipted artifact and malformed receipt is untouched
      And Bnest preserves every previous destination
      And no foreign receipt changes which owned run is kept for a date

  Rule: The restore drill restores one artifact into a root it creates and removes

    # Behaviour: BN-CLI-11
    # Behaviour: BN-BACKUP-17
    # Exemption(e2e): the browser and HTTP client cannot run the restore drill Mix task or read its printed evidence and temporary root; alternative-proof: bnest-app:test:integration / The drill restores a synthetic artifact and prints redacted evidence
    @e2e-exempt
    Scenario: The drill restores a synthetic artifact and prints redacted evidence
      Given an isolated destination holding a verified synthetic artifact of 1 room, 3 messages and 2 push subscriptions with deliveries "pending" and "delivered"
      And a restorable regular file sits outside the destination
      And a directory sits inside the destination
      And a symbolic link inside the destination points to a restorable file outside it
      When the restore drill task is run against that artifact
      Then it exits 0 and its first line is "Restore drill: restored the artifact into a fresh isolated root"
      And it prints the line "Rooms readable: 1"
      And it prints the line "Messages readable: 3, in ascending order"
      And it prints the line "Push subscriptions: 2"
      And it prints the line "Delivery states: delivered, pending"
      And its last line is "Restore root: removed"

    # Exemption(e2e): the browser and HTTP client cannot read the restore drill's printed output; alternative-proof: bnest-app:test:integration / The drill prints no private value
    @e2e-exempt
    Scenario: The drill prints no private value
      Given an isolated destination holding a synthetic artifact
      When the restore drill task is run against that artifact
      Then it exits 0 and its first line is "Restore drill: restored the artifact into a fresh isolated root"
      And its output carries no message body, push credential, filesystem path or artifact name

    # Behaviour: BN-CLI-14
    # Exemption(e2e): the browser and HTTP client cannot read the restore root or the destination bytes that the drill leaves behind; alternative-proof: bnest-app:test:integration / The drill leaves the destination unchanged and removes its root
    @e2e-exempt
    Scenario: The drill leaves the destination unchanged and removes its root
      Given an isolated destination holding a synthetic artifact
      When the restore drill task is run against that artifact
      Then it restored the artifact once into a fresh root that no longer exists
      And the destination listing and every file's bytes are unchanged
      And the live database is not opened

    # Behaviour: BN-CLI-15
    # Exemption(e2e): the browser and HTTP client cannot run the restore drill Mix task with a bad argument list or read its usage line; alternative-proof: bnest-app:test:integration / The drill without exactly one artifact name raises its usage line
    @e2e-exempt
    Scenario Outline: The drill without exactly one artifact name raises its usage line
      Given an isolated destination holding a synthetic artifact
      When the restore drill task is run with the arguments "<arguments>"
      Then it stops with the restore drill usage line
      And nothing is restored

      Examples:
        | arguments          |
        |                    |
        | --artifact         |
        | --folder one       |
        | --artifact one two |

    # Behaviour: BN-CLI-16
    # Exemption(e2e): the browser and HTTP client cannot run the restore drill Mix task against an unreadable destination or read its output; alternative-proof: bnest-app:test:integration / The drill reports an unreadable destination as one fixed line
    @e2e-exempt
    Scenario: The drill reports an unreadable destination as one fixed line
      Given an isolated destination holding a synthetic artifact
      And the backup destination can no longer be read
      When the restore drill task is run against the unreadable destination
      Then it exits non-zero and prints only the line "Restore drill: the backup destination could not be read."
      And its output carries no message body, push credential, filesystem path or artifact name
      And no restore root is created

  Rule: The restore drill refuses an artifact that fails its integrity proof

    # Behaviour: BN-CLI-13
    # Exemption(e2e): the browser and HTTP client cannot run the restore drill Mix task against a cut-short artifact or read its exit status and temporary root; alternative-proof: bnest-app:test:integration / The drill refuses an artifact cut short of its last bytes
    @e2e-exempt
    Scenario: The drill refuses an artifact cut short of its last bytes
      Given an isolated destination holding a synthetic artifact cut short of its last bytes
      When the restore drill task is run against that artifact
      Then it exits non-zero
      And it prints only the line "Restore drill: the artifact could not be restored."
      And it tried one restore of the artifact, and the root it created no longer exists
      And its output carries no message body, push credential, filesystem path or artifact name
      And the destination listing and every file's bytes are unchanged
      And the live database is not opened

  Rule: The restore drill restores only a regular file inside the configured destination

    # Behaviour: BN-CLI-12
    # Exemption(e2e): the browser and HTTP client cannot run the restore drill Mix task with a target outside the destination or a directory or link inside it, or read its refusal; alternative-proof: bnest-app:test:integration / The drill refuses a target that is not a regular file inside the destination
    @e2e-exempt
    Scenario Outline: The drill refuses a target that is not a regular file inside the destination
      Given an isolated destination holding a synthetic artifact
      And <target>
      When <action>
      Then it exits non-zero
      And it prints only the line "Restore drill: refused. The artifact must be a regular file inside the configured backup destination."
      And nothing is restored
      And no restore root is created
      And the live database is not opened

      Examples:
        | target                                                                        | action                                                                                               |
        | a restorable regular file sits outside the destination                        | the restore drill task is run against the file outside the destination by its absolute path         |
        | a restorable regular file sits outside the destination                        | the restore drill task is run against the file outside the destination by a relative path that climbs out of it |
        | a directory sits inside the destination                                       | the restore drill task is run against that directory                                                 |
        | a symbolic link inside the destination points to a restorable file outside it | the restore drill task is run against that symbolic link                                             |

  Rule: A backup holds the chat photos its snapshot references

    # Behaviour: BN-BACKUP-21
    # Exemption(e2e): the browser and HTTP client cannot read the backup's photo folder or run the scheduled backup against a chat photo; alternative-proof: bnest-app:test:integration / A backup holds the photos the chat references
    @e2e-exempt
    Scenario: A backup holds the photos the chat references
      Given an isolated destination and two chat photos sent by two test users
      When the backup handler runs
      Then every photo the backup snapshot references is in the backup's photo folder
      And the receipt counts the two photos

    # Behaviour: BN-BACKUP-22
    # Exemption(e2e): the browser and HTTP client cannot make a chat photo unreadable on disk or read the backup's partial folders; alternative-proof: bnest-app:test:integration / A photo copy failure still backs up the database and says photos are incomplete
    @e2e-exempt
    Scenario: A photo copy failure still backs up the database and says photos are incomplete
      Given an isolated destination and a chat photo that cannot be read
      When the backup handler runs
      Then the run succeeds and the database artifact is kept
      And the receipt says the photos are incomplete with the reason "io_failed"
      And no partial backup folder is left

    # Behaviour: BN-BACKUP-23
    # Exemption(e2e): the browser and HTTP client cannot delete a live chat photo or run the restore drill Mix task; alternative-proof: bnest-app:test:integration / A photo deleted after the backup still restores from it
    @e2e-exempt
    Scenario: A photo deleted after the backup still restores from it
      Given an isolated destination holding a backup with one chat photo
      And the live chat photo is deleted
      When the restore drill task is run against that artifact
      Then it exits 0 and prints the line "Photos readable: 1 (" followed by a byte count

    # Behaviour: BN-BACKUP-24
    # Exemption(e2e): the browser and HTTP client cannot run retention or read the destination's photo folders; alternative-proof: bnest-app:test:integration / Retention removes a dropped backup's photo folder and keeps links shared with retained ones
    @e2e-exempt
    Scenario: Retention removes a dropped backup's photo folder and keeps links shared with retained ones
      Given owned backups for eight WIB dates each holding one chat photo
      When retention runs
      Then the photo folder of the dropped backup is removed
      And every retained backup still holds its photo

    # Behaviour: BN-BACKUP-25
    # Exemption(e2e): the browser and HTTP client cannot run the restore drill Mix task against a backup made before photos were backed up; alternative-proof: bnest-app:test:integration / A legacy backup with no photo folder restores with no photos
    @e2e-exempt
    Scenario: A legacy backup with no photo folder restores with no photos
      Given an isolated destination holding a backup written before photos were backed up
      When the restore drill task is run against that artifact
      Then it exits 0 and prints the line "Photos: none in this backup"

    # Behaviour: BN-BACKUP-26
    # Exemption(e2e): the browser and HTTP client cannot run the restore drill Mix task against a backup whose photos were not copied; alternative-proof: bnest-app:test:integration / A backup whose photos were incomplete restores its database and says so
    @e2e-exempt
    Scenario: A backup whose photos were incomplete restores its database and says so
      Given an isolated destination holding a backup whose photos were incomplete
      When the restore drill task is run against that artifact
      Then it exits 0 and prints the line "Photos: incomplete in this backup (io_failed)"

    # Behaviour: BN-BACKUP-27
    # Exemption(e2e): the browser and HTTP client cannot run the restore drill Mix task against a damaged photo folder or read its refusal; alternative-proof: bnest-app:test:integration / The drill refuses a backup photo folder that is not as written
    @e2e-exempt
    Scenario Outline: The drill refuses a backup photo folder that is not as written
      Given an isolated destination holding a backup with one chat photo
      And <defect>
      When the restore drill task is run against that artifact
      Then it exits non-zero and prints only the line "Restore drill: the backup photos could not be read."
      And the destination listing and every file's bytes are unchanged
      And the live database is not opened

      # Only filesystem shapes are rows here. A file name that holds a path separator (a name that climbs out of its
      # folder, or names two levels) cannot exist as a file name on Linux, so no row can hold one; those names are
      # refused by the domain's name checks, which the domain unit tests cover on their own.
      Examples:
        | defect                                                                 |
        | the photo folder is a symbolic link to a folder outside it             |
        | a photo folder's owner folder is a symbolic link                       |
        | a photo in the folder is a symbolic link                               |
        | a photo in the folder is a directory                                   |
        | a photo in the folder is a named pipe                                  |
        | a file in the folder is not a photo                                    |
        | the receipt counts a different number of photos than the folder holds  |
        | the receipt counts photos but the photo folder is absent               |

  Rule: The restore drill exits zero for a restore with no messages or no deliveries

    # Behaviour: BN-DOC-02
    # Exemption(e2e): the browser and HTTP client cannot run the restore drill Mix task or read its printed evidence; alternative-proof: bnest-app:test:integration / reports a restore of no messages without claiming an order and bnest-app:test:integration / reports a restore that holds no delivery state
    @e2e-exempt
    Scenario Outline: A restore drill with no messages or no deliveries still exits 0
      Given an isolated destination holding a verified synthetic artifact of 1 room, <messages> messages and 2 push subscriptions with no delivery state
      When the restore drill task is run against that artifact
      Then it exits 0 and its first line is "Restore drill: restored the artifact into a fresh isolated root"
      And it prints the line "<line>"

      Examples:
        | messages | line                  |
        | 0        | Messages readable: 0  |
        | 2        | Delivery states: none |

  Rule: A test cannot reach the production backup directory

    # Behaviour: BN-BACKUP-13
    # Exemption(e2e): the browser and HTTP client cannot change the test run's backup configuration path or repository root, which are fixed before the server starts; alternative-proof: bnest-app:test:integration / The test environment refuses the production backup destination
    @e2e-exempt
    Scenario: The test environment refuses the production backup destination
      Given the test environment
      When a test resolves the repository's default backup directory
      Then the operation fails closed before any file is created
      And the listing of the default backup directory is unchanged
