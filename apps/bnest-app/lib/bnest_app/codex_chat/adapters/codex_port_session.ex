defmodule BnestApp.CodexChat.Adapters.CodexPortSession do
  @moduledoc """
  The `BnestApp.CodexChat.Ports.AgentSession` over the local Codex CLI: each session is a
  process that runs the bundled Node chat runner through a port and forwards the runner's
  events to its owner.

  When the runner exits, the owner receives an error event and the session stays open until
  the owner closes it, refusing every later prompt with `{:error, :closed}`.
  """

  @behaviour BnestApp.CodexChat.Ports.AgentSession
  use GenServer

  alias BnestApp.CodexChat.Adapters.SystemCodex
  alias BnestApp.CodexChat.Domain.RunnerEvent

  @impl BnestApp.CodexChat.Ports.AgentSession
  def open(owner, thread_id, model, reasoning_effort, repository_mode)
      when repository_mode in [:read_only, :workspace_write] do
    GenServer.start(__MODULE__, {owner, thread_id, model, reasoning_effort, repository_mode})
  end

  def open(_owner, _thread_id, _model, _reasoning_effort, _repository_mode),
    do: {:error, :invalid_repository_mode}

  # `images` are absolute paths to photos the Codex agent reads with the prompt.
  @impl BnestApp.CodexChat.Ports.AgentSession
  def send_prompt(session, prompt, images \\ []) do
    GenServer.call(session, {:send_prompt, prompt, images})
  end

  @impl BnestApp.CodexChat.Ports.AgentSession
  def close(session) do
    GenServer.stop(session, :normal)
  catch
    :exit, _reason -> :ok
  end

  @spec bundled_runner() :: String.t()
  def bundled_runner do
    Application.app_dir(:bnest_app, "priv/codex/chat_runner.mjs")
  end

  @impl GenServer
  def init({owner, thread_id, model, reasoning_effort, repository_mode}) do
    monitor = Process.monitor(owner)

    {:ok,
     %{
       owner: owner,
       monitor: monitor,
       port: open_port(thread_id, model, reasoning_effort, repository_mode)
     }}
  end

  @impl GenServer
  def handle_call({:send_prompt, _prompt, _images}, _from, %{port: nil} = state),
    do: {:reply, {:error, :closed}, state}

  def handle_call({:send_prompt, prompt, images}, _from, state) do
    payload = Jason.encode!(%{type: "prompt", prompt: prompt, images: images}) <> "\n"
    {:reply, port_command(state.port, payload), state}
  end

  @impl GenServer
  def handle_info({port, {:data, {:eol, line}}}, %{port: port} = state) do
    notify_owner(state.owner, line)
    {:noreply, state}
  end

  def handle_info({port, {:exit_status, status}}, %{port: port} = state) do
    send(
      state.owner,
      {:codex, self(), {:error, RunnerEvent.exit_message(status)}}
    )

    {:noreply, %{state | port: nil}}
  end

  def handle_info(
        {:DOWN, monitor, :process, owner, _reason},
        %{monitor: monitor, owner: owner} = state
      ) do
    {:stop, :normal, state}
  end

  @impl GenServer
  def terminate(_reason, %{port: port}) when is_port(port) do
    Port.close(port)
  catch
    :error, :badarg -> :ok
  end

  def terminate(_reason, _state), do: :ok

  defp open_port(thread_id, model, reasoning_effort, repository_mode) do
    config = Application.fetch_env!(:bnest_app, :codex)

    runner =
      System.get_env("BNEST_CODEX_RUNNER") || Keyword.get(config, :runner, bundled_runner())

    working_directory = Keyword.fetch!(config, :working_directory)
    executable = System.find_executable("node") || raise "Node.js is required to run Codex"

    Port.open(
      {:spawn_executable, String.to_charlist(executable)},
      [
        :binary,
        :exit_status,
        {:line, 1_048_576},
        {:args,
         Enum.map(
           [
             runner,
             working_directory,
             model,
             reasoning_effort,
             thread_id || "",
             sandbox_mode(repository_mode),
             # The host Codex CLI for `codexPathOverride`, resolved past the npm shim; the
             # fixture runner only reads argv[3..6], so the extra argument is safe when tests
             # select the fixture.
             SystemCodex.resolve(System.get_env("PATH", "")) || ""
           ],
           &String.to_charlist/1
         )},
        {:cd, String.to_charlist(working_directory)}
      ]
    )
  end

  defp sandbox_mode(:read_only), do: "read-only"
  defp sandbox_mode(:workspace_write), do: "workspace-write"

  defp port_command(port, payload) do
    Port.command(port, payload)
    :ok
  rescue
    ArgumentError -> {:error, :closed}
  end

  defp notify_owner(owner, line) do
    case Jason.decode(line) do
      {:ok, event} ->
        forward_runner_event(owner, event)

      {:error, _reason} ->
        send(owner, {:codex, self(), {:error, RunnerEvent.invalid_data_message()}})
    end
  end

  defp forward_runner_event(owner, %{"type" => "thread_started", "thread_id" => thread_id}),
    do: send(owner, {:codex, self(), {:thread_started, thread_id}})

  defp forward_runner_event(owner, %{
         "type" => "assistant_update",
         "item_id" => item_id,
         "text" => text
       }),
       do: send(owner, {:codex, self(), {:assistant_update, item_id, text}})

  defp forward_runner_event(owner, %{"type" => "assistant_update", "text" => text}),
    do: send(owner, {:codex, self(), {:assistant_update, "assistant-message", text}})

  defp forward_runner_event(owner, %{
         "type" => "reasoning_update",
         "item_id" => item_id,
         "text" => text
       }),
       do: send(owner, {:codex, self(), {:reasoning_update, item_id, text}})

  defp forward_runner_event(owner, %{
         "type" => "activity_update",
         "item_id" => item_id,
         "text" => text
       }),
       do: send(owner, {:codex, self(), {:activity_update, item_id, text}})

  defp forward_runner_event(owner, %{
         "type" => "image_generated",
         "item_id" => item_id,
         "file" => file
       })
       when is_binary(item_id) and is_binary(file) and file != "" do
    send(owner, {:codex, self(), {:image_generated, file}})
  end

  defp forward_runner_event(owner, %{"type" => "turn_completed"}),
    do: send(owner, {:codex, self(), :turn_completed})

  defp forward_runner_event(owner, %{"type" => "error", "message" => message}),
    do: send(owner, {:codex, self(), {:error, sanitize_runner_error(message)}})

  defp forward_runner_event(owner, %{"type" => "resume_failed", "message" => message}),
    do: send(owner, {:codex, self(), {:resume_failed, sanitize_runner_error(message)}})

  defp forward_runner_event(owner, _event),
    do: send(owner, {:codex, self(), {:error, RunnerEvent.invalid_data_message()}})

  # Host Codex plugin MCP servers that are not logged in print transport noise to the runner's
  # stderr, and the SDK embeds it in the turn error the runner forwards. Noise lines always
  # carry `rmcp::`, so only those lines are removed; blank lines go too, and every other line
  # passes through unchanged.
  defp sanitize_runner_error(message) when is_binary(message) do
    case message
         |> String.split("\n")
         |> Enum.reject(&(transport_noise?(&1) or String.trim(&1) == ""))
         |> Enum.join("\n") do
      "" -> "Codex reported an error."
      cleaned -> cleaned
    end
  end

  defp sanitize_runner_error(_message), do: RunnerEvent.invalid_data_message()

  defp transport_noise?(line), do: String.contains?(line, "rmcp::")
end
