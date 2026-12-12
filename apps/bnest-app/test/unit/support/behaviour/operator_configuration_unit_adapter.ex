defmodule BnestApp.Behaviour.OperatorConfiguration.UnitAdapter do
  @moduledoc """
  The unit layer adapter for operator_configuration.feature.
  """

  alias BnestApp.Backup.Domain.ConfigLocation
  alias BnestApp.Behaviour.OperatorConfigurationModel, as: Model
  alias BnestApp.Operations
  alias BnestApp.RuntimeSettings
  alias BnestApp.Storage.Domain.PointerPath
  alias BnestApp.Test.InMemory.ReleaseEnvironment

  @spec install(map()) :: map()
  def install(context) do
    context
    |> Map.put(:operator_config_adapter, __MODULE__)
    |> Map.put(:operator_config, %{})
  end

  @spec release(map()) :: term()
  def release(context), do: context

  defp put_config(context, patch),
    do: %{context | operator_config: Map.merge(context.operator_config, patch)}

  @spec push_env(map(), String.t(), String.t(), term()) :: term()
  def push_env(context, public_file, private_file, subject) do
    put_config(context, %{public_file: public_file, private_file: private_file, subject: subject})
  end

  @spec derive_push(map()) :: term()
  def derive_push(context) do
    %{public_file: public_file, private_file: private_file, subject: subject} =
      context.operator_config

    env =
      %{}
      |> maybe_put("BNEST_DEPLOY_WEB_PUSH_PUBLIC_KEY_FILE", public_file)
      |> maybe_put("BNEST_DEPLOY_WEB_PUSH_PRIVATE_KEY_FILE", private_file)
      |> maybe_put("BNEST_WEB_PUSH_SUBJECT", subject)

    read = fn _path -> "" end

    outcome =
      try do
        _ = RuntimeSettings.push_config!(env, read)
        {:ok, :configured}
      rescue
        e in RuntimeError -> {:error, Exception.message(e)}
      end

    put_config(context, %{push_outcome: outcome})
  end

  defp maybe_put(env, _name, "(unset)"), do: env
  defp maybe_put(env, _name, ""), do: env
  defp maybe_put(env, name, value), do: Map.put(env, name, value)

  @spec assert_push(map(), term()) :: term()
  def assert_push(context, boot) do
    case context.operator_config.push_outcome do
      {:error, message} ->
        unless message == boot do
          raise "push boot raised #{message}, expected #{boot}"
        end

        context

      {:ok, _} ->
        raise "push boot succeeded, expected #{boot}"
    end
  end

  @spec stable_env(map(), term()) :: term()
  def stable_env(context, stable) do
    put_config(context, %{stable: stable})
  end

  @spec derive_dev(map()) :: term()
  def derive_dev(context) do
    %{stable: stable} = context.operator_config
    env = maybe_put(%{}, "BNEST_STABLE", stable)
    mode = RuntimeSettings.stable_mode?(env)
    put_config(context, %{stable_mode: mode})
  end

  @spec assert_dev(map(), term(), term()) :: term()
  def assert_dev(context, reload, watchers) do
    %{stable: stable, stable_mode: mode} = context.operator_config
    {exp_reload, exp_watchers} = Model.dev_config(stable)

    got_reload = if mode, do: :off, else: :on
    got_watchers = if mode, do: :none, else: :watchers

    unless got_reload == exp_reload and got_watchers == exp_watchers do
      raise "dev config mismatch"
    end

    unless to_string(got_reload) == reload do
      raise "reload is #{got_reload}, expected #{reload}"
    end

    want_watchers = if exp_watchers == :none, do: "none", else: "esbuild,Tailwind"

    unless watchers == want_watchers do
      raise "watchers are #{watchers}, expected #{want_watchers}"
    end

    context
  end

  @spec peer_env(map(), term(), term()) :: term()
  def peer_env(context, peer, reachable) do
    put_config(context, %{peer: peer, reachable: reachable})
  end

  @spec check_readiness(map()) :: term()
  def check_readiness(context) do
    %{peer: peer, reachable: reachable} = context.operator_config
    env = ReleaseEnvironment.install()

    procs = [BnestApp.Storage.Records, BnestApp.Identity, BnestApp.CodexChat.ModelCatalog]
    Enum.each(procs, &ReleaseEnvironment.put_running(env, &1, true))

    case peer do
      "(unset)" -> ReleaseEnvironment.put_peer(env, nil, false)
      "" -> ReleaseEnvironment.put_peer(env, nil, false)
      named -> ReleaseEnvironment.put_peer(env, named, reachable == "yes")
    end

    liveness = Operations.liveness()
    readiness = Operations.readiness()
    health = Operations.health()
    put_config(context, %{liveness: liveness, readiness: readiness, health: health})
  end

  @spec assert_readiness(map(), term(), term(), term()) :: term()
  def assert_readiness(context, live, ready, health) do
    %{peer: peer, reachable: reachable} = context.operator_config
    {exp_live, exp_ready, exp_health} = Model.readiness(peer, reachable)

    unless to_string(exp_live) == live do
      raise "liveness mismatch"
    end

    unless to_string(exp_ready) == ready do
      raise "readiness mismatch"
    end

    want_health =
      case exp_health do
        :ready_200 -> "200 ready"
        :not_ready_503 -> health
      end

    unless health == want_health do
      raise "health is #{health}, expected #{want_health}"
    end

    assert_readiness_outcome(context, exp_ready)
  end

  defp assert_readiness_outcome(context, exp_ready) do
    case {context.operator_config.liveness, context.operator_config.readiness} do
      {{:ok, %{status: "live"}}, {:ok, %{status: "ready"}}} when exp_ready == :ready ->
        context

      {{:ok, %{status: "live"}}, {:error, :peer_unavailable}} when exp_ready == :not_ready ->
        context

      {{:ok, %{status: "live"}}, {:error, :not_ready}} when exp_ready == :not_ready ->
        context

      other ->
        raise "readiness outcome is #{inspect(other)}"
    end
  end

  @spec deploy_env(map(), term(), term()) :: term()
  def deploy_env(context, missing, origin) do
    put_config(context, %{missing: missing, origin: origin})
  end

  @spec attempt_prepare(map()) :: term()
  def attempt_prepare(context) do
    %{missing: missing, origin: origin} = context.operator_config

    message =
      if missing == "(none)" do
        case Model.origin_message(origin) do
          :ok -> :prepared
          msg -> msg
        end
      else
        Model.deploy_message(missing)
      end

    put_config(context, %{prepare: message})
  end

  @spec assert_prepare(map(), String.t()) :: term()
  def assert_prepare(context, message) do
    case context.operator_config.prepare do
      :prepared ->
        raise "prepare succeeded, expected #{message}"

      actual ->
        unless actual == message do
          raise "prepare refused #{actual}, expected #{message}"
        end

        context
    end
  end

  @spec cluster_env(map(), term()) :: term()
  def cluster_env(context, query) do
    put_config(context, %{query: query})
  end

  @spec derive_cluster(map()) :: term()
  def derive_cluster(context) do
    %{query: query} = context.operator_config
    env = maybe_put(%{}, "DNS_CLUSTER_QUERY", query)
    dns = RuntimeSettings.dns_cluster_query(env)
    child = RuntimeSettings.dns_cluster_child(dns)
    put_config(context, %{dns: dns, child: child})
  end

  @spec assert_cluster(map(), term()) :: term()
  def assert_cluster(context, cluster) do
    %{query: query, child: child} = context.operator_config

    case Model.cluster_for(query) do
      :no_cluster ->
        unless child == {DNSCluster, [query: :ignore]} do
          raise "cluster should be ignored"
        end

        unless cluster == "no cluster" do
          raise "cluster is not #{cluster}"
        end

        context

      {:dns, _q} ->
        unless match?({DNSCluster, [query: _]}, child) do
          raise "cluster child mismatch"
        end

        unless String.starts_with?(cluster, "DNS ") do
          raise "cluster is not #{cluster}"
        end

        context
    end
  end

  @spec transport_env(map(), term(), term()) :: term()
  def transport_env(context, host, scheme) do
    put_config(context, %{host: host, scheme: scheme})
  end

  @spec derive_transport(map()) :: term()
  def derive_transport(context) do
    %{host: host, scheme: scheme} = context.operator_config
    decision = Model.transport(host, scheme)
    put_config(context, %{decision: decision})
  end

  @spec assert_transport(map(), term(), term()) :: term()
  def assert_transport(context, bind, answer) do
    %{host: host, scheme: scheme, decision: decision} = context.operator_config
    expected = Model.transport(host, scheme)

    unless decision == expected do
      raise "transport mismatch"
    end

    want_answer = if expected == :redirect, do: "redirect to HTTPS + HSTS", else: "serve"

    unless answer == want_answer do
      raise "answer is #{answer}, expected #{want_answer}"
    end

    unless Model.loopback_bind?(bind) do
      raise "bind is not loopback"
    end

    context
  end

  # Storage pointer: the pure resolution reads the scenario's variable and setting. An unset
  # value is absent, and the default is the marker "(default)".
  @spec storage_pointer_env(map(), term(), term()) :: term()
  def storage_pointer_env(context, variable, setting) do
    put_config(context, %{pointer_variable: variable, pointer_setting: setting})
  end

  @spec resolve_storage_pointer(map()) :: term()
  def resolve_storage_pointer(context) do
    %{pointer_variable: variable, pointer_setting: setting} = context.operator_config

    pointer =
      PointerPath.resolve(
        maybe_put(%{}, "BNEST_STORAGE_CONFIG", variable),
        unset_nil(setting),
        fn -> "(default)" end
      )

    put_config(context, %{pointer_path: pointer})
  end

  @spec assert_storage_pointer(map(), term()) :: term()
  def assert_storage_pointer(context, pointer) do
    actual = context.operator_config.pointer_path

    unless actual == pointer do
      raise "storage pointer is #{actual}, expected #{pointer}"
    end

    context
  end

  # Backup configuration and repository root: the same pure resolution, per value.
  @spec backup_config_env(map(), term(), term()) :: term()
  def backup_config_env(context, variable, setting) do
    put_config(context, %{config_variable: variable, config_setting: setting})
  end

  @spec backup_root_env(map(), term(), term()) :: term()
  def backup_root_env(context, variable, setting) do
    put_config(context, %{root_variable: variable, root_setting: setting})
  end

  @spec resolve_backup(map()) :: term()
  def resolve_backup(context) do
    %{
      config_variable: config_variable,
      config_setting: config_setting,
      root_variable: root_variable,
      root_setting: root_setting
    } = context.operator_config

    config =
      ConfigLocation.config_path(
        maybe_put(%{}, "BNEST_BACKUP_CONFIG", config_variable),
        unset_nil(config_setting),
        fn -> "(default)" end
      )

    root =
      ConfigLocation.repository_root(
        maybe_put(%{}, "BNEST_REPOSITORY_ROOT", root_variable),
        unset_nil(root_setting),
        fn -> "(default)" end
      )

    put_config(context, %{backup_config: config, backup_root: root})
  end

  @spec assert_backup(map(), term(), String.t()) :: term()
  def assert_backup(context, config, root) do
    %{backup_config: actual_config, backup_root: actual_root} = context.operator_config

    unless actual_config == config and actual_root == root do
      raise "backup resolved to #{actual_config} and #{actual_root}, expected #{config} and #{root}"
    end

    context
  end

  defp unset_nil("(unset)"), do: nil
  defp unset_nil(value), do: value
end
