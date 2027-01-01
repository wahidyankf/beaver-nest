import Config

config :bnest_app, :identity_cutover_enabled, true
config :bnest_app, :scheduler_automatic?, false
# Mounts the test-only testing-control routes (see BnestAppWeb.TestingRoutes). Only this file
# sets it, so dev and production builds never mount them.
config :bnest_app, :testing_control, true

# Fixed synthetic VAPID keypair (never a real deployment secret -- generated
# once via `WebPush.Vapid.generate_keypair/0` and hardcoded here so test
# runs are deterministic/reproducible).
config :web_push, :vapid,
  public_key:
    "BPGxd0fDWxgSZ-Xx3woJ2NshVgXsIIZp3Y1kPEcR8tM3_MBfPIJRJmH8unEa3SWfcgTIdhWOT95xw6poaIffyuI",
  private_key: "172QFip6G1cnH9jJ4ZCrCGNq33f6UFgjIe2MWzvsUlU",
  subject: "mailto:test@example.com"

# Every test run, the end-to-end servers included, pushes through the recording sender:
# it never dials a real Apple/Mozilla/Chromium provider, and it names the synthetic
# `push.allowed.example.com` provider host, which the subscription allowlist therefore
# accepts so tests can use an https/allowlisted-shaped endpoint. The unit layer swaps in
# its in-memory doubles below.
config :bnest_app, BnestApp.PushNotifications, push_sender: BnestApp.Test.RecordingPushSender

config :bnest_app, :storage_profile, {:test, System.get_env("BNEST_TEST_RUN_ID")}

if System.get_env("BNEST_TEST_LAYER") == "integration" do
  run_id =
    System.get_env("BNEST_TEST_RUN_ID") ||
      "mix-" <>
        (8
         |> :crypto.strong_rand_bytes()
         |> Base.url_encode64(padding: false)
         |> String.downcase())

  runtime_root =
    System.get_env("BNEST_RUNTIME_ROOT") ||
      Path.expand("../../../data/test/runs/#{run_id}", __DIR__)

  sqlite_root = Path.expand("~/bnest/data/test/runs/#{run_id}")
  flat_runs_root = Path.expand("../../../data/test/runs", __DIR__)
  sqlite_runs_root = Path.expand("~/bnest/data/test/runs")

  # A flat-primary secondary process (BNEST_TEST_INSTANCE_ID set) runs on its own flat instance root,
  # `<flat runs>/<run>/instances/<instance id>` (ADR 001, sections 1 and 3). Only the run base is validated, created
  # and marked here; the instance root is checked for its place under that base and nothing is written into it.
  instance_root =
    if System.get_env("BNEST_TEST_INSTANCE_ID") != nil and
         runtime_root
         |> Path.expand()
         |> Path.dirname()
         |> Path.basename() == "instances",
       do: Path.expand(runtime_root)

  run_base_root =
    if instance_root do
      instance_root
      |> Path.dirname()
      |> Path.dirname()
    else
      runtime_root
    end

  if instance_root do
    instance_id = System.get_env("BNEST_TEST_INSTANCE_ID")

    unless Regex.match?(~r/\A[a-z0-9]{16}\z/, instance_id) and
             Path.basename(instance_root) == instance_id and
             Path.dirname(instance_root) == Path.join(run_base_root, "instances") do
      raise "test instance root must be the instance's own child of the run base"
    end
  end

  # A secondary process of an instance (BNEST_TEST_INSTANCE_ID set) resolves Backup's default destination in the
  # instance's own `backup-repository/`, as the running server does after its switch (BnestApp.TestInstance.Switch).
  # The run base has no repository. The id is checked here, because only a flat instance root was checked above.
  backup_repository_root =
    case System.get_env("BNEST_TEST_INSTANCE_ID") do
      nil ->
        Path.join(sqlite_root, "backup-repository")

      instance_id ->
        unless Regex.match?(~r/\A[a-z0-9]{16}\z/, instance_id),
          do: raise("the test instance id must be 16 lowercase letters or digits")

        Path.join([sqlite_root, "instances", instance_id, "backup-repository"])
    end

  # Test config runs before application modules are available. Enforce the same
  # exact-child invariant here before creating or writing either runtime root.
  Enum.each(
    [{run_base_root, flat_runs_root}, {sqlite_root, sqlite_runs_root}],
    fn {candidate, parent} ->
      candidate = Path.expand(candidate)

      if Path.dirname(candidate) != parent or Path.basename(candidate) != run_id or
           candidate == parent do
        raise "test runtime must be one run-id child of its dedicated test root"
      end

      case File.lstat(candidate) do
        {:ok, %File.Stat{type: :symlink}} ->
          raise "test runtime cannot be a symlink"

        {:ok, %File.Stat{type: :directory}} ->
          marker_path = Path.join(candidate, ".bnest-test-run.json")

          marker =
            case File.read(marker_path) do
              {:ok, bytes} -> JSON.decode!(bytes)
              {:error, _reason} -> raise "existing test runtime has no readable marker"
            end

          if marker["schemaVersion"] != 1 or marker["recordType"] != "bnest-test-run" or
               marker["runId"] != run_id or marker["owner"] != "bnest-test-harness" do
            raise "existing test runtime marker is invalid"
          end

        {:ok, _not_directory} ->
          raise "test runtime must be a directory"

        _not_symlink ->
          :ok
      end
    end
  )

  created_at = DateTime.utc_now(:second)

  marker = %{
    "schemaVersion" => 1,
    "recordType" => "bnest-test-run",
    "runId" => Path.basename(run_base_root),
    "createdAt" => DateTime.to_iso8601(created_at),
    "owner" => "bnest-test-harness"
  }

  Enum.each(~w(general apps/beaver-nest system users), fn relative ->
    File.mkdir_p!(Path.join(run_base_root, relative))
  end)

  File.mkdir_p!(sqlite_root)

  marker =
    marker
    |> Map.put("pid", System.pid())
    |> Map.put(
      "hostname",
      case :inet.gethostname() do
        {:ok, hostname} -> List.to_string(hostname)
        {:error, _reason} -> "local"
      end
    )

  encoded_marker = JSON.encode!(marker)

  run_base_root
  |> Path.join(".bnest-test-run.json")
  |> File.write!(encoded_marker)

  sqlite_root
  |> Path.join(".bnest-test-run.json")
  |> File.write!(encoded_marker)

  # The storage pointer and the backup configuration live in the SQLite run base, beside the
  # instance databases, so the flat base stays data-free (see BnestApp.TestInstance.Paths).
  # The backup repository root lies under the paired run base, so nothing resolves a path under the shared
  # `~/bnest/data/test/` tree. A test instance sets its own repository root (BnestApp.TestInstance.Switch).
  config :bnest_app,
    runtime_root: instance_root || run_base_root,
    test_sqlite_root: sqlite_root,
    storage_config_path: Path.join(sqlite_root, "storage-config/storage.json"),
    backup_config_path: Path.join(sqlite_root, "storage-config/backup.json"),
    backup_repository_root: backup_repository_root,
    # The flat run base the ownership check reads. A flat-primary spawn re-points `:runtime_root` at its
    # instance root, so the check cannot read that key (see BnestAppWeb.TestingControl.Guard).
    test_flat_run_root: run_base_root,
    test_runtime_owned: true

  config :bnest_app, storage_profile: {:test, run_id}
else
  # The unit layer never resolves the real `~/.config/bnest/storage.json` pointer, which names
  # the production database: its pointer path is absent under the run's own test directory,
  # so storage falls back to that run's isolated default.
  unit_run_id =
    System.get_env("BNEST_TEST_RUN_ID") ||
      "unit-" <>
        (8
         |> :crypto.strong_rand_bytes()
         |> Base.url_encode64(padding: false)
         |> String.downcase())

  # A headless CLI scenario may opt into production's default pointer location
  # (`~/.config/bnest/storage.json`) with `BNEST_TEST_DEFAULT_POINTER=1`, honoured only when
  # HOME itself lies under the system temporary directory, so that location is a scratch
  # file and the operator's real pointer can never be resolved.
  scratch_default_pointer? =
    System.get_env("BNEST_TEST_DEFAULT_POINTER") == "1" and
      "~"
      |> Path.expand()
      |> String.starts_with?(
        System.tmp_dir!()
        |> Path.expand()
        |> Kernel.<>("/")
      )

  config :bnest_app,
    runtime_root: nil,
    test_flat_run_root: nil,
    test_sqlite_root: nil,
    storage_config_path:
      if(scratch_default_pointer?,
        do: nil,
        else: Path.expand("~/bnest/data/test/runs/#{unit_run_id}/storage-config/storage.json")
      ),
    test_runtime_owned: false

  config :bnest_app, storage_profile: {:test, unit_run_id}

  # The unit layer hashes, notifies and revokes through in-memory doubles; the identity
  # store stays the record-backed one, which unit tests point at in-memory record stores.
  # The preference store stays record-backed for the same reason: the unit drivers read
  # theme preferences through the record repository they start over in-memory record
  # stores, and the Preferences unit tests pass their own in-memory store as `store:`.
  # Sifat Allah's progress store stays record-backed the same way: the unit driver runs the
  # Sifat Allah LiveView and the SQLite-migration journey reads learning progress through the
  # record repository, and the SifatAllah unit tests pass their own in-memory store as `store:`.
  # Codex chat's transcript store stays record-backed too: the in-memory store serves no
  # application records, the unit drivers and the SQLite-migration journey reach `:chat`
  # through the record repository, and the CodexChat unit tests pass their own store.

  # Codex chat's repository images are the in-memory double in this unit branch, which reads no file
  # and whose drivers install a synthetic repository per scenario. Integration keeps the real
  # adapter that config/config.exs sets.
  config :bnest_app, BnestApp.CodexChat,
    repository_images: BnestApp.Test.InMemory.RepositoryImages,
    attachment_store: BnestApp.Test.InMemory.AttachmentStore

  config :bnest_app, BnestApp.Identity,
    credential_hasher: BnestApp.Test.InMemory.CredentialHasher,
    session_notifier: BnestApp.Test.InMemory.SessionNotifier,
    subscription_revoker: BnestApp.Test.InMemory.SubscriptionRevoker

  # Family Chat runs over the in-memory room store a unit test installs, and publishes to a
  # recorder.
  config :bnest_app, BnestApp.FamilyChat,
    room_store: BnestApp.Test.InMemory.RoomStore,
    message_publisher: BnestApp.Test.InMemory.MessagePublisher,
    attachment_store: BnestApp.Test.InMemory.AttachmentStore

  # Push Notifications keeps its subscriptions and deliveries on that same installed room
  # store's agent, as both tables live in Family Chat's database, and sends to a push-client
  # double that answers per endpoint and records each request.
  config :bnest_app, BnestApp.PushNotifications,
    subscription_store: BnestApp.Test.InMemory.SubscriptionStore,
    delivery_store: BnestApp.Test.InMemory.DeliveryStore,
    push_sender: BnestApp.Test.InMemory.PushSender

  # The Scheduler keeps its schedules and runs in the in-memory schedule store a unit test
  # installs; its tasks and tick handlers stay the configured ones.
  config :bnest_app, BnestApp.Scheduler, schedule_store: BnestApp.Test.InMemory.ScheduleStore

  # Backup keeps its configuration, destination files and snapshots in in-memory doubles a
  # unit test installs; the snapshot copies the installed in-memory room store. The unit
  # layer therefore never reads or writes a backup configuration file, a destination
  # directory or a database.
  config :bnest_app, BnestApp.Backup,
    config_store: BnestApp.Test.InMemory.BackupConfigStore,
    artifact_store: BnestApp.Test.InMemory.ArtifactStore,
    database_snapshot: BnestApp.Test.InMemory.DatabaseSnapshot,
    attachment_archive: BnestApp.Test.InMemory.AttachmentArchive,
    capacity_probe: BnestApp.Test.InMemory.CapacityProbe,
    ignore_check: BnestApp.Test.InMemory.IgnoreCheck

  # Operations reads the revision, slot and peer from an in-memory release environment a unit
  # test installs, so the unit layer never reads the deployment's environment variables or
  # dials a peer node.
  config :bnest_app, BnestApp.Operations,
    release_environment: BnestApp.Test.InMemory.ReleaseEnvironment
end

# The unit layer keeps its own isolated SQLite path for Family Chat, which must never resolve through the real
# `~/.config/bnest/storage.json` pointer during tests (that file is shared/production-adjacent). The integration
# layer has no such setting: Family Chat resolves `Storage.database_path()` as production does, which is the test
# instance's database (ADR 001, section 1). `FamilyChat.Adapters.SqliteRoomStore` self-heals the connection onto
# that path before each operation.
family_chat_run_id =
  System.get_env("BNEST_TEST_RUN_ID") ||
    "unit-" <>
      (8
       |> :crypto.strong_rand_bytes()
       |> Base.url_encode64(padding: false)
       |> String.downcase())

unless System.get_env("BNEST_TEST_LAYER") == "integration" do
  config :bnest_app,
    family_chat_sqlite_path:
      Path.expand("~/bnest/data/test/family-chat/#{family_chat_run_id}/bnest.sqlite3")
end

# A test that runs a backup without setting `BNEST_BACKUP_CONFIG` must never resolve the
# real `~/.config/bnest/backup.json`: its destination is the production backup directory,
# where an artifact would be written and retention would prune. Every test run gets its own
# unconfigured backup configuration path instead.
unless System.get_env("BNEST_TEST_LAYER") == "integration" do
  config :bnest_app,
    backup_config_path:
      Path.expand("~/bnest/data/test/backup-config/#{family_chat_run_id}/backup.json")
end

# The unconfigured default destination is `<repository root>/data/backup`, and the compiled
# checkout's (or an inherited `BNEST_REPOSITORY_ROOT`'s) is the production backup directory
# in the permanent checkout. Every test run resolves its own root instead, which this setting
# makes win over that variable. A `mix test` run never creates it, so no git repository
# ignores its `data/backup` and a backup into the unconfigured default fails closed; a test
# that needs a working default installs an isolated repository
# (`BnestApp.TestBackupDestination.default_repository!/1`), and the end-to-end runtime
# creates this path as one for its run. It lies outside the run's SQLite root, because
# Backup refuses a destination inside the live database's directory. The integration layer
# sets its own root above, under the paired run base.
unless System.get_env("BNEST_TEST_LAYER") == "integration" do
  config :bnest_app,
    backup_repository_root:
      Path.expand("~/bnest/data/test/backup-repository/#{family_chat_run_id}")
end

# Both layers talk to the fixture agent session and offer the fixture model catalog. Only a
# `BNEST_CODEX_RUNNER` naming the bundled fixture runner, which the end-to-end servers set,
# selects the real port session. Any other value, an empty or missing path, or a real Codex
# runner inherited from the shell, fails closed to the fixture session, so a test run never
# starts a real Codex. The file is compared by identity, so a relative or symlinked path to
# the fixture still counts. The transcript store stays record-backed.
codex_fixture_runner =
  Path.expand("../../../libs/ts-test-support/src/codex/codex_fixture_runner.mjs", __DIR__)

fixture_codex_runner? =
  with runner when runner not in [nil, ""] <- System.get_env("BNEST_CODEX_RUNNER"),
       {:ok, %File.Stat{type: :regular, inode: inode, major_device: device}} <-
         File.stat(runner),
       {:ok, %File.Stat{inode: ^inode, major_device: ^device}} <-
         File.stat(codex_fixture_runner) do
    true
  else
    _not_the_fixture_runner -> false
  end

agent_session =
  if fixture_codex_runner?,
    do: BnestApp.CodexChat.Adapters.CodexPortSession,
    else: BnestApp.Test.CodexFixtureSession

config :bnest_app, BnestApp.CodexChat,
  agent_session: agent_session,
  model_discovery: BnestApp.Test.CodexFixtureModels

config :argon2_elixir,
  argon2_type: 2,
  m_cost: 8,
  t_cost: 1,
  parallelism: 1

# We don't run a server during test. If one is required,
# you can enable the server option below.
config :bnest_app, BnestAppWeb.Endpoint,
  http: [ip: {127, 0, 0, 1}, port: 4002],
  secret_key_base: "T0v3TGsG47MqIa6FIYGgWKEDFQxeD58eLszvlCUH8KFhGJXBH6hQLPe7dYY7nKju",
  server: false

# In test we don't send emails
config :bnest_app, BnestApp.Mailer, adapter: Swoosh.Adapters.Test

# Disable swoosh api client as it is only required for production adapters
config :swoosh, :api_client, false

# Print only warnings and errors during test
config :logger, level: :warning

# Playwright shows the stderr of the web server it starts and drops its stdout, so a browser E2E server logs to stderr.
# Without this, the cause of a refused or failed testing-control request is lost.
if System.get_env("PHX_SERVER") == "true",
  do: config(:logger, :default_handler, config: %{type: :standard_error})

# Phoenix reads its parameter filter from the :phoenix application, not from an endpoint. The seed
# bodies carry push keys (`p256dh`, `auth`), accounts carry passwords, and the testing control
# carries the run secret in a header, so none of these words may reach a log line at debug level.
config :phoenix, :filter_parameters, ["password", "secret", "p256dh", "auth"]

# Initialize plugs at runtime for faster test compilation
config :phoenix, :plug_init_mode, :runtime

# Enable helpful, but potentially expensive runtime checks
config :phoenix_live_view,
  enable_expensive_runtime_checks: true

# Sort query params output of verified routes for robust url comparisons
config :phoenix,
  sort_verified_routes_query_params: true
