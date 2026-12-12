defmodule BnestApp.MixProject do
  use Mix.Project

  def project do
    [
      app: :bnest_app,
      version: "0.1.0",
      elixir: "~> 1.18",
      elixirc_paths: elixirc_paths(Mix.env()),
      test_ignore_filters: [
        ~r/test\/behaviour\/steps/,
        ~r/test\/behaviour\/support/
      ],
      test_coverage: test_coverage(),
      start_permanent: Mix.env() == :prod,
      aliases: aliases(),
      dialyzer: [plt_add_apps: [:ex_unit, :mix], flags: [:unmatched_returns, :error_handling]],
      deps: deps(),
      compilers: [:boundary, :phoenix_live_view] ++ Mix.compilers(),
      # Infrastructure applications behave as boundaries for every module, so only the
      # boundaries that list them in `deps` (adapters and `BnestApp.SqliteRepo`) may call them.
      boundary: [
        default: [
          check: [apps: [:ecto, :ecto_sql, :exqlite, :req, :web_push, :argon2_elixir, :mdex]]
        ]
      ],
      listeners: [Phoenix.CodeReloader],
      # Hex audit waivers, by advisory ID only (see the README "Dependency audit" section). Each ID below affects a
      # version already locked on origin/main. Upgrading those versions is the owner's decision, so this change
      # leaves mix.lock untouched. Follow-up: upgrade the packages named in the comments to fixed releases in a
      # separate change, then delete their IDs. `mix hex.audit --check-unused-ignores` fails while an ID is stale.
      # Any advisory not listed here still fails `mix hex.audit`.
      hex: [
        ignore_advisories: [
          # db_connection 2.10.2
          "EEF-CVE-2026-133555",
          # idna 7.1.0
          "EEF-CVE-2026-117678",
          # decimal 3.1.1
          "EEF-CVE-2026-97853",
          # bandit 1.12.4
          "EEF-CVE-2026-110499",
          "EEF-CVE-2026-74836",
          "EEF-CVE-2026-115269",
          "EEF-CVE-2026-111101",
          "EEF-CVE-2026-108525",
          "EEF-CVE-2026-113436",
          "EEF-CVE-2026-109584",
          "EEF-CVE-2026-111103",
          "EEF-CVE-2026-114216",
          "EEF-CVE-2026-116078",
          "EEF-CVE-2026-108529",
          "EEF-CVE-2026-114213",
          "EEF-CVE-2026-110314",
          "EEF-CVE-2026-105660",
          "EEF-CVE-2026-75484",
          "EEF-CVE-2026-105659",
          # lazy_html 0.1.12
          "EEF-CVE-2026-92106",
          # mint 1.9.3
          "EEF-CVE-2026-94194",
          "EEF-CVE-2026-92103",
          "EEF-CVE-2026-91043",
          "EEF-CVE-2026-82672",
          "EEF-CVE-2026-82728",
          "EEF-CVE-2026-82729",
          # phoenix_live_view 1.2.9
          "EEF-CVE-2026-144442",
          "EEF-CVE-2026-126334",
          # plug 1.20.3
          "EEF-CVE-2026-120287",
          # plug_crypto 2.2.0
          "EEF-CVE-2026-105963",
          # phoenix 1.8.11
          "EEF-CVE-2026-128361",
          "EEF-CVE-2026-129344",
          "EEF-CVE-2026-121807",
          # ecto 3.14.2
          "EEF-CVE-2026-118391",
          # phoenix_html 4.3.0
          "EEF-CVE-2026-117645",
          # mdex 0.14.6
          "EEF-CVE-2026-131906",
          "EEF-CVE-2026-134915",
          "EEF-CVE-2026-134916",
          "EEF-CVE-2026-135699",
          "EEF-CVE-2026-136129",
          "EEF-CVE-2026-136130",
          "EEF-CVE-2026-136268",
          "EEF-CVE-2026-137162",
          "EEF-CVE-2026-129522",
          "EEF-CVE-2026-135775",
          # hpax 1.0.4
          "EEF-CVE-2026-129527",
          "EEF-CVE-2026-139970",
          "EEF-CVE-2026-144493"
        ]
      ]
    ]
  end

  # Configuration for the OTP application.
  #
  # Type `mix help compile.app` for more information.
  def application do
    [
      mod: {BnestApp.Application, []},
      extra_applications: [:logger, :runtime_tools]
    ]
  end

  def cli do
    [
      preferred_envs: [precommit: :test]
    ]
  end

  # Specifies which paths to compile per environment.
  defp elixirc_paths(:test) do
    [
      "lib",
      "test/support",
      "test/behaviour",
      "test/unit/support",
      "test/integration/support"
    ]
  end

  defp elixirc_paths(_), do: ["lib"]

  # Specifies your project dependencies.
  #
  # Type `mix help deps` for examples and options.
  defp deps do
    [
      {:phoenix, "~> 1.8.9"},
      {:phoenix_html, "~> 4.1"},
      {:phoenix_live_reload, "~> 1.2", only: :dev},
      {:phoenix_live_view, "~> 1.2.0"},
      {:argon2_elixir, "~> 4.1.3"},
      {:boundary, "~> 0.11", runtime: false},
      {:ex_bdd, github: "wahidyankf/ex-bdd", tag: "v0.1.0", only: :test},
      {:lazy_html, ">= 0.1.0", only: :test},
      {:credo, "~> 1.7", only: [:dev, :test], runtime: false},
      {:dialyxir, "~> 1.4", only: [:dev, :test], runtime: false},
      {:mix_audit, "== 2.1.5", only: [:dev, :test], runtime: false},
      {:phoenix_live_dashboard, "~> 0.8.3"},
      {:esbuild, "~> 0.10", runtime: Mix.env() == :dev},
      {:tailwind, "~> 0.5", runtime: Mix.env() == :dev},
      {:heroicons,
       github: "tailwindlabs/heroicons",
       tag: "v2.2.0",
       sparse: "optimized",
       app: false,
       compile: false,
       depth: 1},
      {:daisyui,
       github: "saadeghi/daisyui",
       tag: "v5.5.20",
       sparse: "packages/bundle",
       app: false,
       compile: false,
       depth: 1},
      {:swoosh, "~> 1.16"},
      {:req, "~> 0.5"},
      {:telemetry_metrics, "~> 1.0"},
      {:telemetry_poller, "~> 1.0"},
      {:gettext, "~> 1.0"},
      {:jason, "~> 1.2"},
      {:dns_cluster, "~> 0.2.0"},
      {:bandit, "~> 1.5"},
      {:ecto, "~> 3.13"},
      {:ecto_sql, "~> 3.13"},
      {:ecto_sqlite3, "~> 0.19"},
      # exqlite 0.42 stops the cleanup of a statement from waiting on a connection that sits in
      # its busy handler. Before it, one connection waiting for the write lock could block the
      # schedulers, and so the lock holder's own process, until the 5 s busy timeout ended.
      {:exqlite, "~> 0.42.0"},
      {:absinthe, "~> 1.12"},
      {:absinthe_plug, "~> 1.5.10"},
      {:absinthe_phoenix, "~> 2.0.5"},
      # Safe GitHub-flavoured Markdown for Codex replies, with an AST gate and sanitizer
      # (docs/explanation/decisions/002-codex-chat-markdown-and-images.md, Decision 1). Only
      # `BnestAppWeb` may call it, through the boundary `deps` in `lib/bnest_app_web.ex`.
      {:mdex, "~> 0.14.6"},
      # RFC 8291 payload encryption + RFC 8292 VAPID signing (tech-doc 004).
      # Re-verified at Phase 5 against Phase 0's dependency-selection review:
      # still hex.pm's only actively-maintained Web Push protocol library
      # (`web_push_encryption` is abandoned), still 0.1.0/MIT as of this
      # check. Only its `WebPush.Vapid`/`WebPush.Encryption` building blocks
      # are used (see `BnestApp.PushNotifications.Adapters.WebPushSender`); the HTTP
      # POST goes through `Req` (already a dependency) so this delivery's own
      # redirect-disabled, bounded-timeout policy applies uniformly rather
      # than depending on `WebPush.send/3`'s internal Finch pool config.
      {:web_push, "~> 0.1.0"}
    ]
  end

  defp test_coverage do
    generated_or_static = [
      BnestAppWeb.CoreComponents,
      BnestAppWeb.Endpoint,
      BnestAppWeb.Telemetry,
      BnestAppWeb.ErrorHTML,
      BnestAppWeb.Gettext,
      BnestAppWeb.Layouts,
      BnestAppWeb.PageController,
      BnestAppWeb.PageHTML,
      BnestAppWeb.ReleaseHeaders,
      BnestAppWeb.Router,
      BnestAppWeb.FamilyChatHTML
    ]

    test_scaffolding = [
      BnestApp.ArchitectureScan,
      BnestApp.Behaviour,
      BnestApp.Behaviour.BoundaryPolicy,
      BnestApp.Behaviour.Driver,
      BnestApp.Behaviour.IntegrationFamilyChatDriver,
      BnestApp.Behaviour.IntegrationHomePageDriver,
      ~r/\bBnestApp\.Test\./,
      BnestApp.Behaviour.UnitFamilyChatDriver,
      BnestApp.Behaviour.UnitHomePageDriver,
      # Scenario adapters and shared fixtures for test_isolation.feature. They drive the test-side
      # lifecycle and the wire, so the unit denominator leaves them out, as it does the drivers.
      BnestApp.Behaviour.TestIsolation.Fixtures,
      BnestApp.Behaviour.TestIsolation.IntegrationAdapter,
      BnestApp.Behaviour.TestIsolation.UnitAdapter,
      # Scenario adapters and shared models for development_commands.feature and
      # release_and_deploy.feature. They drive the tooling command surface, so
      # the unit denominator leaves them out, as it does the drivers.
      BnestApp.Behaviour.DevelopmentCommandsModel,
      BnestApp.Behaviour.DevelopmentCommands.IntegrationAdapter,
      BnestApp.Behaviour.DevelopmentCommands.UnitAdapter,
      BnestApp.Behaviour.ReleaseAndDeployModel,
      BnestApp.Behaviour.ReleaseAndDeploy.IntegrationAdapter,
      BnestApp.Behaviour.ReleaseAndDeploy.UnitAdapter,
      # Scenario adapters and the shared model for operator_commands.feature.
      # They drive the operator command surface, so the unit denominator
      # leaves them out, as it does the drivers.
      BnestApp.Behaviour.OperatorCommandsModel,
      BnestApp.Behaviour.OperatorCommands.IntegrationAdapter,
      BnestApp.Behaviour.OperatorCommands.NotArgon2idHasher,
      BnestApp.Behaviour.OperatorCommands.UnitAdapter,
      # Scenario adapters and the shared model for the proxy scenarios in
      # release_and_deploy.feature. They drive the tooling command surface,
      # so the unit denominator leaves them out, as it does the drivers.
      BnestApp.Behaviour.ProxyModel,
      BnestApp.Behaviour.Proxy.IntegrationAdapter,
      BnestApp.Behaviour.Proxy.UnitAdapter,
      # Failing test double defined in the home-page driver, exercised only
      # by integration driver paths, never by unit runs.
      BnestApp.Behaviour.FailingProgressStore,
      # Scenario adapters and shared models for runtime_configuration.feature
      # and operator_configuration.feature. They drive the configuration
      # surface, so the unit denominator leaves them out, as it does the
      # drivers.
      BnestApp.Behaviour.RuntimeConfigurationModel,
      BnestApp.Behaviour.RuntimeConfiguration.IntegrationAdapter,
      BnestApp.Behaviour.RuntimeConfiguration.UnitAdapter,
      BnestApp.Behaviour.OperatorConfigurationModel,
      BnestApp.Behaviour.OperatorConfiguration.IntegrationAdapter,
      BnestApp.Behaviour.OperatorConfiguration.UnitAdapter,
      # Scenario adapters for http_endpoints.feature. They drive the HTTP
      # boundary surface, so the unit denominator leaves them out, as it does
      # the other scenario adapters.
      BnestApp.Behaviour.HttpEndpoints.IntegrationAdapter,
      BnestApp.Behaviour.HttpEndpoints.IntegrationAdapter.InvalidRolesStore,
      BnestApp.Behaviour.HttpEndpoints.IntegrationAdapter.RejectingStore,
      BnestApp.Behaviour.HttpEndpoints.UnitAdapter,
      BnestApp.Behaviour.HttpEndpoints.UnitAdapter.RejectingStore,
      BnestApp.SchemaSourceScan,
      # Spawns test instances, which only `test:integration` runs, so the unit denominator leaves it out.
      BnestApp.FreshDatabaseCase,
      BnestApp.TestBackupDestination,
      BnestApp.TestIdentity,
      BnestApp.TestInstance,
      # Its facade writes run only on a spawned instance, in test:integration, as TestInstance does.
      BnestApp.TestInstance.Seed,
      # Its request processes and telemetry run in the integration layer, where its tests live; the
      # unit boundary policy forbids process access.
      BnestApp.TestInstance.Requests,
      BnestApp.TestInstance.Switch,
      BnestApp.TestRuntimeRoot,
      BnestAppWeb.ConnCase,
      # The lifecycle answers run only through the endpoint against a spawned instance, which only
      # `test:integration` runs. The guard, request and error modules are pure and unit-tested.
      BnestAppWeb.TestingControl.InstanceController,
      # BDD step definitions and behaviour support compiled into the test env but executed
      # outside the unit run (ExBdd scenarios, integration drivers). Non-production code, so
      # the unit denominator leaves them out, as it does the other scaffolding above.
      ~r/BnestApp\.Behaviour\..*Steps$/,
      BnestApp.Behaviour.IntegrationSupport,
      BnestApp.Behaviour.UnitSupport,
      BnestApp.Behaviour.FeVitestUnitScope,
      # Test-instance schema helpers and the ExUnit case template. They run against spawned
      # instances in `test:integration`, or are compile-time templates, so the unit run never
      # executes them. Non-production code.
      ~r/\.TestInstance\./,
      BnestAppWeb.OwnMessageMarkupFixture,
      BnestAppWeb.ScenarioCase,
      BnestAppWeb.TestingControl.ErrorBody,
      BnestAppWeb.TestingControl.Guard,
      BnestAppWeb.TestingControl.Request,
      BnestAppWeb.TestingControl.Secret
    ]

    # Outbound adapters, inbound adapters and infrastructure entry points: `test:integration`
    # exercises them against real infrastructure, so the unit denominator leaves them out.
    adapters_and_entry_points = [
      ~r/\.Adapters\./,
      BnestApp.Application,
      # The release-time aggregation entry point. It starts the repository and takes the
      # exclusive storage lock around the two migration modules above, so only
      # `test:integration` and release tooling exercise it, as they do those modules.
      BnestApp.Release.Migrations,
      BnestApp.Release.Migrations.FamilyChat,
      BnestApp.Release.Migrations.PersistentSchedules,
      BnestApp.SqliteRepo,
      BnestAppWeb.BootstrapController,
      BnestAppWeb.AdminScheduleSettingsLive,
      BnestAppWeb.AdminSettingsLive,
      BnestAppWeb.ChatImageController,
      BnestAppWeb.GeneratedImageController,
      BnestAppWeb.ChatLive,
      BnestAppWeb.DataMigrationLive,
      BnestAppWeb.FamilyChatController,
      BnestAppWeb.HealthController,
      BnestAppWeb.LoginLive,
      BnestAppWeb.Plugs.GraphQLPipeline,
      BnestAppWeb.SessionController,
      BnestAppWeb.SifatAllahLive,
      BnestAppWeb.StorageLive,
      BnestAppWeb.ThemeController,
      BnestAppWeb.UserAuth,
      BnestAppWeb.Schema,
      BnestAppWeb.Schema.Types.FamilyChatTypes,
      BnestAppWeb.Schema.Types.WebPushTypes,
      BnestAppWeb.Resolvers.FamilyChatResolver,
      BnestAppWeb.Resolvers.WebPushResolver,
      BnestAppWeb.UserSocket,
      Mix.Tasks.Bnest.Backup.Reconcile,
      Mix.Tasks.Bnest.Backup.RestoreDrill,
      Mix.Tasks.Bnest.Identity.Benchmark,
      Mix.Tasks.Bnest.Schema.Audit,
      Mix.Tasks.Bnest.Storage.Migrate,
      Mix.Tasks.Bnest.Storage.Relocate,
      Mix.Tasks.Bnest.Storage.Retire,
      Mix.Tasks.Bnest.Storage.PurgeTestData
    ]

    # Only the unit layer carries a coverage threshold. `test:integration` still exercises
    # the boundary adapters, but its result is a pass or fail, not a measured denominator.
    [
      output: "cover/unit",
      summary: [threshold: 99],
      ignore_modules: generated_or_static ++ test_scaffolding ++ adapters_and_entry_points
    ]
  end

  # Aliases are shortcuts or tasks specific to the current project.
  # For example, to install project dependencies and perform other setup tasks, run:
  #
  #     $ mix setup
  #
  # See the documentation for `Mix` for more info on aliases.
  defp aliases do
    [
      setup: ["deps.get", "assets.setup", "assets.build"],
      "assets.setup": ["tailwind.install --if-missing", "esbuild.install --if-missing"],
      "assets.build": [
        "compile",
        "tailwind bnest_app",
        "esbuild bnest_app",
        "esbuild bnest_app_diagrams"
      ],
      "assets.deploy": [
        "tailwind bnest_app --minify",
        "esbuild bnest_app --minify",
        "esbuild bnest_app_diagrams --minify",
        "phx.digest"
      ],
      precommit: ["compile --warnings-as-errors", "deps.unlock --unused", "format", "test"]
    ]
  end
end
