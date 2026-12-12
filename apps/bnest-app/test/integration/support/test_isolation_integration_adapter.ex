defmodule BnestApp.Behaviour.TestIsolation.IntegrationAdapter do
  @moduledoc """
  The integration layer's adapter for `test_isolation.feature` (ADR 001, sections 1 to 4). It runs the real
  switch (`BnestApp.TestInstance`), the real seed facades, the real storage pointer and SQLite repo, and the
  real endpoint through `BnestApp.Test.TestingControlWire`. "A test" acts in process (`TestInstance`); "a
  client" acts over the wire, as the TypeScript client does.

  Only the scenarios that the integration layer runs call these functions.
  """

  use Boundary, top_level?: true, check: [in: false, out: false]

  import Phoenix.ConnTest

  alias BnestApp.Behaviour.TestIsolation.Fixtures
  alias BnestApp.Identity
  alias BnestApp.Identity.Ports.IdentityStore
  alias BnestApp.SqliteRepo
  alias BnestApp.Storage
  alias BnestApp.Storage.Adapters.FileConfigStore
  alias BnestApp.Test.MigrationFiles
  alias BnestApp.Test.ReleaseSchema
  alias BnestApp.Test.SchemaGolden
  alias BnestApp.Test.TestingControlWire, as: Wire
  alias BnestApp.TestInstance
  alias BnestApp.TestInstance.Paths
  alias BnestAppWeb.TestingControl.Secret
  alias BnestAppWeb.TestingRoutes

  @endpoint BnestAppWeb.Endpoint
  @mount_flags [true, false, nil, "true", 1, :yes]
  @builds [:prod, :dev]
  @outside_peer {203, 0, 113, 9}

  @doc """
  Installs the adapter for a scenario and the run secret the wire needs. The release hook drops whatever
  the scenario left current, so no instance outlives its scenario.
  """
  @spec prepare(map()) :: term()
  def prepare(context) do
    _ = Wire.put_secret!()

    context
    |> Map.put(:isolation_adapter, __MODULE__)
    |> Map.put(:isolation, %{instance_id: nil, fail_after: nil, env: :test})
  end

  @doc """
  Clears the wire state and the run secret. The current instance is dropped by the fresh-database hook in
  `test/behaviour/support/integration.exs`, which runs for every integration scenario.
  """
  @spec release(map()) :: term()
  def release(context) do
    Wire.cleanup!()
    context
  end

  @doc "The current instance's id and generation in this process, or nil."
  @spec current(term()) :: term()
  def current(_context) do
    case TestInstance.state() do
      nil -> nil
      instance -> %{instance_id: instance.instance_id, generation: instance.paths.generation}
    end
  end

  @doc "What `GET /state` reports as the current instance."
  @spec server_state(term()) :: term()
  def server_state(_context) do
    %{"instance" => instance} = Wire.json(Wire.send_request(:get, Wire.prefix() <> "/state"))

    case instance do
      nil ->
        nil

      %{"instanceId" => id, "generation" => generation} ->
        %{instance_id: id, generation: generation}
    end
  end

  @spec choose_instance_id(map()) :: term()
  def choose_instance_id(context),
    do: put_isolation(context, :instance_id, Fixtures.new_instance_id())

  @spec inject_failure(map(), term()) :: term()
  def inject_failure(context, step), do: put_isolation(context, :fail_after, step)

  @doc """
  Spawns through `TestInstance.spawn!/2`. `opts`: `:phase`, `:seed` (a seed map), and `:usernames` (the
  usernames the seed sends). A refusal or failure is answered as data, with its step and, for a seed,
  the invalid field.
  """
  @spec spawn_instance(map(), keyword()) :: term()
  def spawn_instance(context, opts) do
    run = TestInstance.application_run!()

    spawn_opts =
      [
        instance_id: context.isolation.instance_id,
        label: "isolation",
        phase: Keyword.get(opts, :phase, :sqlite_primary),
        fail_after: context.isolation.fail_after
      ] ++ seed_option(opts)

    observed =
      try do
        {:ok, observe_spawn(TestInstance.spawn!(run, spawn_opts))}
      rescue
        error in TestInstance.Error -> {:error, refusal(error)}
      end

    context
    |> Map.put(:spawn, observed)
    |> Map.put(:sent_usernames, Keyword.get(opts, :usernames, []))
  end

  @doc "The previous test ends: its instance is dropped and the next test chooses its own id."
  @spec end_test(map()) :: term()
  def end_test(context) do
    case TestInstance.state() do
      nil -> :ok
      instance -> :ok = TestInstance.drop!(instance)
    end

    context
    |> Map.put(:previous_spawn, Map.get(context, :spawn))
    |> put_isolation(:instance_id, nil)
  end

  @doc "Deletes the current instance over the wire, then deletes it again. Answers the two statuses."
  @spec delete_current(map()) :: term()
  def delete_current(context) do
    path = Wire.prefix() <> "/instances/" <> context.isolation.instance_id
    first = Wire.send_request(:delete, path)
    again = Wire.send_request(:delete, path)

    Map.put(context, :delete, %{first: first.status, again: {again.status, error_code(again)}})
  end

  # Seeding after a spawn, and the testing-control answers over the wire. Each answer is the status and the
  # body the route gave, with the values the request sent.

  @seed_key "test-seed-once"

  @doc "Given a seeded current instance: spawns one when none is current, then seeds it under the test key."
  @spec prepare_seeded(map()) :: term()
  def prepare_seeded(context) do
    context =
      if TestInstance.state() do
        context
      else
        context |> choose_instance_id() |> spawn_instance(phase: :flat_primary)
      end

    seed_request(context, :new_key)
  end

  @doc """
  A running scheduler task, so the switch sees the scheduler busy. The task is released when the test process
  exits, through `on_exit`, so no later scenario inherits it.
  """
  @spec hold_scheduler_task(map()) :: term()
  def hold_scheduler_task(context) do
    {:ok, task} =
      Task.Supervisor.start_child(BnestApp.Scheduler.Tasks, fn ->
        receive do
          :release -> :ok
        end
      end)

    ExUnit.Callbacks.on_exit(fn -> finish_held_task(task) end)
    context
  end

  @doc """
  A seed request under the test key over the wire. `:new_key` and `:same_body` send the first seed, `:other_body`
  another seed, and `:not_current` the first seed to an instance that is not current.
  """
  @spec seed_request(map(), term()) :: term()
  def seed_request(context, mode) do
    target =
      cond do
        mode == :not_current -> Fixtures.new_instance_id()
        instance = TestInstance.state() -> instance.instance_id
        true -> Fixtures.new_instance_id()
      end

    seed =
      if mode == :other_body,
        do: Fixtures.accounts_seed(target, ["admin"]),
        else: Fixtures.accounts_seed(target, ["parent"])

    conn =
      Wire.send_request(
        :post,
        Wire.prefix() <> "/instances/" <> target <> "/seed",
        %{"seedKey" => @seed_key, "seed" => seed}
      )

    context
    |> Map.put(:isolation_answer, %{
      status: conn.status,
      body: Wire.json(conn),
      sent: [@seed_key, target]
    })
    |> Map.put(:seed_usernames, Fixtures.seeded_usernames(seed))
  end

  @doc """
  A spawn request over the wire. `:other_run` presents another run id, which the route refuses before anything
  else. `:plain` presents the run's own id, and is refused while a scheduler task runs or an instance is current.
  """
  @spec spawn_request(map(), term()) :: term()
  def spawn_request(context, variant) do
    run = TestInstance.application_run!()

    run_id =
      case variant do
        :other_run -> Base.encode16(:crypto.strong_rand_bytes(8), case: :lower)
        :plain -> run.run_id
      end

    conn =
      Wire.send_request(:post, Wire.prefix() <> "/instances", %{
        "runId" => run_id,
        "label" => "isolation"
      })

    sent = if variant == :other_run, do: [run_id], else: []
    Map.put(context, :isolation_answer, %{status: conn.status, body: Wire.json(conn), sent: sent})
  end

  @doc "Whether the first account of the last seed logs in with the synthetic password."
  @spec seed_account_login(map()) :: term()
  def seed_account_login(context), do: login(hd(context.seed_usernames), Fixtures.password())

  @doc "How many accounts of the last seed the current instance holds."
  @spec seed_account_count(map()) :: non_neg_integer()
  def seed_account_count(context),
    do: Enum.count(context.seed_usernames, &account_present?(context, &1))

  defp finish_held_task(task) do
    ref = Process.monitor(task)
    send(task, :release)

    receive do
      {:DOWN, ^ref, :process, ^task, _reason} -> :ok
    after
      1_000 -> :ok
    end
  end

  @doc """
  A client's create request under one variant: `:no_header`, `:wrong_header`, `:forwarded` or
  `:non_loopback`. It is sent over the wire, and the same request to a missing route is recorded for
  comparison.
  """
  @spec create_request(map(), term()) :: term()
  def create_request(context, variant) do
    run = TestInstance.application_run!()
    body = %{"runId" => run.run_id, "label" => "isolation"}
    opts = request_opts(variant)

    conn = Wire.send_request(:post, Wire.prefix() <> "/instances", body, opts)

    Map.put(context, :request, %{
      response: Wire.summary(conn),
      missing: Wire.missing_route(:post, body, opts),
      status: conn.status
    })
  end

  @spec setup_open?(term()) :: boolean()
  def setup_open?(_context), do: get(build_conn(), "/setup").status == 200

  @spec account_present?(term(), String.t()) :: boolean()
  def account_present?(_context, username) do
    store = Identity.adapter(:identity_store).new(Storage.active_store())
    match?({:ok, _record}, IdentityStore.read_username(store, username))
  end

  @spec readiness_generation(term()) :: term()
  def readiness_generation(_context) do
    json_response(get(build_conn(), "/health/ready"), 200)["storageGeneration"]
  end

  @doc """
  The schema of the current instance, observed and then dropped, then the release database built and
  measured, so only one database is ever current. The comparison names both fingerprints and the migration
  files the versions must equal.
  """
  @spec compare_release_schema(map()) :: term()
  def compare_release_schema(context) do
    run = TestInstance.application_run!()
    instance = ReleaseSchema.observe()
    :ok = TestInstance.drop!(TestInstance.state())

    Map.put(context, :comparison, %{
      instance: instance,
      release: ReleaseSchema.with_release_build(run, &ReleaseSchema.observe/0),
      files: MigrationFiles.versions()
    })
  end

  @doc "The instance's schema equals the release build's, and both equal the committed schema golden."
  @spec schema_identical?(map()) :: boolean()
  def schema_identical?(%{comparison: comparison}) do
    golden = SchemaGolden.committed()

    comparison.instance.fingerprint == comparison.release.fingerprint and
      comparison.instance.schema == golden and comparison.release.schema == golden
  end

  @doc "Both databases hold exactly the committed migration files' versions, in order."
  @spec versions_exact?(map()) :: boolean()
  def versions_exact?(%{comparison: comparison}) do
    comparison.instance.versions == comparison.files and
      comparison.release.versions == comparison.files
  end

  @doc "Records the build environment that the mount decision is taken for."
  @spec set_build_environment(map(), term()) :: term()
  def set_build_environment(context, env), do: put_isolation(context, :env, env)

  @doc """
  The mount decision for the build, with the flag on, and every flag value for the production and development
  builds. This layer runs only the test build, so it asks the same compile-time gate that the router asks,
  `BnestAppWeb.TestingRoutes.mounted?/2`, for each build environment.
  """
  @spec decide_mounts(map()) :: term()
  def decide_mounts(context) do
    Map.put(context, :mount, %{
      decision: TestingRoutes.mounted?(context.isolation.env, true),
      checks: for(build <- @builds, flag <- @mount_flags, do: TestingRoutes.mounted?(build, flag))
    })
  end

  @doc "Whether the spawn finished its migrations and its seed: the state it returned with."
  @spec spawn_completion(map()) :: term()
  def spawn_completion(context) do
    %{
      migrated: ReleaseSchema.applied_versions() == MigrationFiles.versions(),
      seeded: Enum.map(context.sent_usernames, &{&1, account_present?(context, &1)})
    }
  end

  @doc "Logs in as the first account the spawn listed, through the production login route."
  @spec login_seeded(map()) :: term()
  def login_seeded(context) do
    {:ok, %{accounts: [username | _rest]}} = context.spawn
    login(username, Fixtures.password())
  end

  @doc """
  The approved admin that `test_instances.feature` starts from: a fresh instance seeded with one admin, and
  that admin logged in through the production login route. A login the route refuses fails the Given.
  """
  @spec establish_admin(map()) :: term()
  def establish_admin(context) do
    context = spawn_with_admin(context)
    {:ok, %{accounts: [username]}} = context.spawn
    password = Fixtures.password()

    case login(username, password) do
      :ok ->
        Map.put(context, :previous_admin, %{username: username, password: password})

      :error ->
        raise "the approved admin cannot log in to its own instance"
    end
  end

  @doc """
  Replaces the current instance: the current one is dropped, then a fresh instance seeded with its own admin
  is spawned. The dropped spawn is kept as `previous_spawn`, and the previous admin's credentials stay in the
  context for the refusal check.
  """
  @spec replace_instance(map()) :: term()
  def replace_instance(context), do: context |> end_test() |> spawn_with_admin()

  @doc """
  Presents the previous admin's credentials to the production login route: `:ok` when it opens a session,
  `:error` when it refuses (a refusal redirects back to the login page with no identity cookie).
  """
  @spec login_as_previous_admin(map()) :: term()
  def login_as_previous_admin(context) do
    %{username: username, password: password} = context.previous_admin
    login(username, password)
  end

  @doc "The instance directories, the storage pointer and the backup configuration that still name the instance."
  @spec leftovers(map()) :: term()
  def leftovers(context) do
    paths = instance_paths(context)

    [paths.sqlite_instance_root, paths.flat_instance_root, paths.backup_config_path]
    |> Enum.filter(&File.exists?/1)
    |> Kernel.++(pointer_leftovers(paths))
  end

  @spec instance_directories(map()) :: term()
  def instance_directories(context) do
    paths = instance_paths(context)

    [paths.sqlite_instance_root, paths.flat_instance_root]
    |> Enum.filter(&File.dir?/1)
  end

  @doc """
  The SQLite database and sidecar files under either shared run base, read from disk. The run base is the
  same root the end-of-run audit checks, so an instance's files are never counted here: its teardown is
  proved by `leftovers/1`, which names its directories.
  """
  @spec run_base_database_files(term()) :: term()
  def run_base_database_files(_context), do: TestInstance.base_database_files()

  @doc "The rows the current database holds in its record and Family Chat message tables."
  @spec database_contents(term()) :: term()
  def database_contents(_context) do
    %{rows: [[records]]} = SqliteRepo.query!("SELECT count(*) FROM bnest_records")
    %{rows: [[messages]]} = SqliteRepo.query!("SELECT count(*) FROM family_chat_messages")
    %{records: records, chat_messages: messages}
  end

  # Helpers

  defp observe_spawn(instance) do
    {:ok, registry} = TestInstance.seed_registry(instance)

    accounts =
      registry
      |> Map.get(:keys, %{})
      |> Map.get("spawn", %{})
      |> Map.get(:accounts, [])

    %{
      instance_id: instance.instance_id,
      generation: instance.paths.generation,
      phase: instance.phase,
      accounts: Enum.map(accounts, & &1.username)
    }
  end

  defp refusal(%TestInstance.Error{reason: reason, step: step, detail: detail}) do
    %{reason: reason, step: step, invalid: invalid(detail)}
  end

  defp invalid(%{code: :seed_invalid, reason: reason, path: path}),
    do: %{reason: reason, path: path}

  defp invalid(_detail), do: nil

  defp seed_option(opts) do
    case Keyword.get(opts, :seed) do
      nil -> []
      seed -> [seed: {"spawn", seed}]
    end
  end

  # A fresh instance id, seeded with one synthetic admin whose username carries that id's short form.
  defp spawn_with_admin(context) do
    context = choose_instance_id(context)
    seed = Fixtures.accounts_seed(context.isolation.instance_id, ["admin"])
    spawn_instance(context, seed: seed, usernames: Fixtures.seeded_usernames(seed))
  end

  # The production route answers a valid login with a redirect to "/" and the identity cookie, and a
  # refused one with a redirect back to "/login" and no cookie.
  defp login(username, password) do
    conn =
      build_conn()
      |> post("/login", %{"login" => %{"username" => username, "password" => password}})

    if conn.status == 302 and Plug.Conn.get_resp_header(conn, "location") == ["/"] and
         Map.has_key?(conn.resp_cookies, "_bnest_identity"),
       do: :ok,
       else: :error
  end

  defp request_opts(:no_header), do: [headers: [{"accept", "application/json"}]]

  defp request_opts(:wrong_header) do
    [
      headers: [
        {"accept", "application/json"},
        {Secret.header(), Fixtures.wrong_secret()}
      ]
    ]
  end

  defp request_opts(:forwarded) do
    [headers: Wire.default_headers() ++ [{"x-forwarded-for", Fixtures.forwarded_ip()}]]
  end

  defp request_opts(:non_loopback),
    do: [headers: Wire.default_headers(), remote_ip: @outside_peer]

  defp error_code(conn) do
    case Jason.decode(conn.resp_body) do
      {:ok, %{"error" => %{"code" => code}}} -> code
      _other -> nil
    end
  end

  defp instance_paths(context) do
    run = TestInstance.application_run!()

    {:ok, paths} =
      Paths.derive(run.path, run.sqlite_path, run.run_id, context.isolation.instance_id)

    paths
  end

  # The storage pointer names an instance by its generation, so a pointer that still names this instance
  # is a leftover of it.
  defp pointer_leftovers(paths) do
    pointer = FileConfigStore.pointer_path()

    case File.read(pointer) do
      {:ok, bytes} -> if String.contains?(bytes, paths.generation), do: [pointer], else: []
      {:error, _reason} -> []
    end
  end

  defp put_isolation(context, key, value) do
    %{context | isolation: Map.put(context.isolation, key, value)}
  end
end
