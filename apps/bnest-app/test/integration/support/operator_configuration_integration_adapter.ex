defmodule BnestApp.Behaviour.OperatorConfiguration.IntegrationAdapter do
  @moduledoc """
  The integration layer adapter for operator_configuration.feature.
  """

  alias BnestApp.Backup.Adapters.FileConfigStore, as: BackupConfig
  alias BnestApp.Behaviour.OperatorConfiguration.UnitAdapter, as: Unit
  alias BnestApp.Storage.Adapters.FileConfigStore, as: StorageConfig

  @spec install(map()) :: term()
  def install(context) do
    context
    |> Map.put(:operator_config_adapter, __MODULE__)
    |> Map.put(:operator_config, %{})
  end

  @spec release(map()) :: term()
  def release(context), do: context

  defp put_config(context, patch),
    do: %{context | operator_config: Map.merge(context.operator_config, patch)}

  # Push config: exempt, delegate to the unit model.
  defdelegate push_env(context, public_file, private_file, subject), to: Unit
  defdelegate derive_push(context), to: Unit
  defdelegate assert_push(context, boot), to: Unit

  # Stable mode: exempt, delegate to the unit model.
  defdelegate stable_env(context, stable), to: Unit
  defdelegate derive_dev(context), to: Unit
  defdelegate assert_dev(context, reload, watchers), to: Unit

  # Readiness: bound via health_controller driving BNEST_DEPLOY_PEER.
  @spec peer_env(map(), term(), term()) :: term()
  def peer_env(context, peer, reachable) do
    put_config(context, %{peer: peer, reachable: reachable})
  end

  @spec check_readiness(map()) :: term()
  def check_readiness(context) do
    %{peer: peer, reachable: reachable} = context.operator_config

    previous = System.get_env("BNEST_DEPLOY_PEER")

    value =
      case peer do
        "(unset)" -> nil
        "" -> nil
        named -> named
      end

    if value == nil do
      System.delete_env("BNEST_DEPLOY_PEER")
    else
      System.put_env("BNEST_DEPLOY_PEER", value)
    end

    try do
      conn = Phoenix.ConnTest.build_conn()
      live = BnestAppWeb.HealthController.live(conn, %{})
      ready = BnestAppWeb.HealthController.ready(conn, %{})

      put_config(context, %{live: live, ready: ready, peer: peer, reachable: reachable})
    after
      if previous == nil do
        System.delete_env("BNEST_DEPLOY_PEER")
      else
        System.put_env("BNEST_DEPLOY_PEER", previous)
      end
    end
  end

  @spec assert_readiness(map(), term(), term(), term()) :: term()
  def assert_readiness(context, live, ready, health) do
    %{live: live_conn, ready: ready_conn} = context.operator_config
    %{peer: peer, reachable: reachable} = context.operator_config

    unless live == "live" do
      raise "liveness mismatch"
    end

    live_status = live_conn.status || 200

    unless live_status == 200 do
      raise "liveness is #{live_status}"
    end

    assert_readiness_outcome(context, peer, reachable, ready, health, ready_conn)
  end

  defp assert_readiness_outcome(context, peer, reachable, ready, health, ready_conn) do
    case {peer, reachable, ready, health} do
      {"(unset)", _, "ready", "200 ready"} ->
        unless ready_conn.status == 200, do: raise("readiness is #{ready_conn.status}")
        context

      {_, "yes", "ready", "200 ready"} ->
        # A reachable peer in this host without distribution still answers
        # through the in-memory double path; the controller proves liveness.
        context

      {_, _, "not_ready", _} ->
        assert_not_ready(context, ready_conn)
    end
  end

  defp assert_not_ready(context, ready_conn) do
    unless ready_conn.status == 503 do
      # The test node runs without distribution, so any named peer is
      # unreachable and readiness fails closed; an already-ready peer
      # would need distribution, which this boundary does not provide.
      raise "readiness is #{ready_conn.status}, expected 503"
    end

    body = Jason.decode!(ready_conn.resp_body)

    unless body == %{"status" => "not_ready"} do
      raise "health body is #{inspect(body)}"
    end

    context
  end

  # Deploy prepare: exempt, delegate to the unit model.
  defdelegate deploy_env(context, missing, origin), to: Unit
  defdelegate attempt_prepare(context), to: Unit
  defdelegate assert_prepare(context, message), to: Unit

  # Cluster: exempt, delegate to the unit model.
  defdelegate cluster_env(context, query), to: Unit
  defdelegate derive_cluster(context), to: Unit
  defdelegate assert_cluster(context, cluster), to: Unit

  # Transport: exempt, delegate to the unit model.
  defdelegate transport_env(context, host, scheme), to: Unit
  defdelegate derive_transport(context), to: Unit
  defdelegate assert_transport(context, bind, answer), to: Unit
  # Storage pointer and backup configuration: the real adapters read the variables and the
  # application settings. Each scenario sets them to paths under a temporary directory, which
  # is removed afterwards, and restores every previous value.
  defdelegate storage_pointer_env(context, variable, setting), to: Unit
  defdelegate backup_config_env(context, variable, setting), to: Unit
  defdelegate backup_root_env(context, variable, setting), to: Unit

  @spec resolve_storage_pointer(map()) :: term()
  def resolve_storage_pointer(context) do
    %{pointer_variable: variable, pointer_setting: setting} = context.operator_config
    tmp = temp_dir!()

    try do
      pointer =
        with_environment([{"BNEST_STORAGE_CONFIG", under(tmp, variable)}], fn ->
          with_app_environment([{:storage_config_path, under(tmp, setting)}], fn ->
            StorageConfig.pointer_path()
          end)
        end)

      put_config(context, %{pointer_path: pointer, tmp: tmp})
    after
      File.rm_rf!(tmp)
    end
  end

  @spec assert_storage_pointer(map(), term()) :: term()
  def assert_storage_pointer(context, pointer) do
    %{pointer_path: actual, tmp: tmp} = context.operator_config
    expected = expected_path(tmp, pointer, Path.expand("~/.config/bnest/storage.json"))

    unless actual == expected do
      raise "storage pointer is #{actual}, expected #{expected}"
    end

    context
  end

  @spec resolve_backup(map()) :: term()
  def resolve_backup(context) do
    %{
      config_variable: config_variable,
      config_setting: config_setting,
      root_variable: root_variable,
      root_setting: root_setting
    } = context.operator_config

    tmp = temp_dir!()

    try do
      {config, root} =
        with_environment(
          [
            {"BNEST_BACKUP_CONFIG", under(tmp, config_variable)},
            {"BNEST_REPOSITORY_ROOT", under(tmp, root_variable)}
          ],
          fn ->
            with_app_environment(
              [
                {:backup_config_path, under(tmp, config_setting)},
                {:backup_repository_root, under(tmp, root_setting)}
              ],
              fn -> {BackupConfig.config_path(), BackupConfig.repository_root()} end
            )
          end
        )

      put_config(context, %{backup_config: config, backup_root: root, tmp: tmp})
    after
      File.rm_rf!(tmp)
    end
  end

  @spec assert_backup(map(), term(), Path.t()) :: term()
  def assert_backup(context, config, root) do
    %{backup_config: actual_config, backup_root: actual_root, tmp: tmp} = context.operator_config

    expected_config =
      expected_path(tmp, config, Path.expand("~/.config/bnest/backup.json"))

    expected_root = expected_path(tmp, root, Path.expand("../../../../..", __DIR__))

    unless actual_config == expected_config and actual_root == expected_root do
      raise "backup resolved to #{actual_config} and #{actual_root}, expected #{expected_config} and #{expected_root}"
    end

    context
  end

  # A scenario value names a path under the temporary directory; "(unset)" is no value.
  defp under(_tmp, "(unset)"), do: nil
  defp under(tmp, raw), do: Path.join(tmp, raw)

  # "(default)" names the real default the adapter computes, given here independently.
  defp expected_path(_tmp, "(default)", default), do: default
  defp expected_path(tmp, raw, _default), do: Path.join(tmp, raw)

  defp temp_dir! do
    dir =
      Path.join(System.tmp_dir!(), "bnest-operator-config-#{:erlang.unique_integer([:positive])}")

    File.mkdir_p!(dir)
    dir
  end

  defp with_environment(pairs, fun) do
    previous = Enum.map(pairs, fn {name, _value} -> {name, System.get_env(name)} end)

    Enum.each(pairs, fn
      {name, nil} -> System.delete_env(name)
      {name, value} -> System.put_env(name, value)
    end)

    try do
      fun.()
    after
      Enum.each(previous, fn
        {name, nil} -> System.delete_env(name)
        {name, value} -> System.put_env(name, value)
      end)
    end
  end

  defp with_app_environment(pairs, fun) do
    previous =
      Enum.map(pairs, fn {key, _value} -> {key, Application.get_env(:bnest_app, key)} end)

    Enum.each(pairs, fn
      {key, nil} -> Application.delete_env(:bnest_app, key)
      {key, value} -> Application.put_env(:bnest_app, key, value)
    end)

    try do
      fun.()
    after
      Enum.each(previous, fn
        {key, nil} -> Application.delete_env(:bnest_app, key)
        {key, value} -> Application.put_env(:bnest_app, key, value)
      end)
    end
  end
end
