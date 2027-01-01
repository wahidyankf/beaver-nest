defmodule BnestApp.CodexChat.ModelCatalog do
  @moduledoc """
  The models the local Codex agent offers, discovered once at start through the configured
  `BnestApp.CodexChat.Ports.ModelDiscovery` and validated here. Only the latest Luna, Terra and Sol are kept
  (`BnestApp.CodexChat.Domain.ModelAccess.offered?/1`, ADR 006). An invalid, failed, or empty discovery falls back
  to Terra.
  """

  use GenServer

  alias BnestApp.CodexChat
  alias BnestApp.CodexChat.Domain.ModelAccess
  alias BnestApp.CodexChat.Domain.Settings

  require Logger

  @efforts ~w(none minimal low medium high xhigh max ultra)
  # Named and specified as the local Codex lists Terra, so a failed discovery never offers an older id.
  @fallback [
    %{
      id: "gpt-6.1-terra",
      display_name: "GPT-6.1 Terra",
      default_reasoning_effort: "low",
      supported_reasoning_efforts: ~w(low medium high xhigh max ultra),
      is_default: false
    }
  ]

  @type model :: %{
          id: String.t(),
          display_name: String.t(),
          default_reasoning_effort: String.t(),
          supported_reasoning_efforts: [String.t()],
          is_default: boolean()
        }

  @spec start_link(keyword()) :: GenServer.on_start()
  def start_link(options) do
    case Keyword.get(options, :name, __MODULE__) do
      nil -> GenServer.start_link(__MODULE__, options)
      name -> GenServer.start_link(__MODULE__, options, name: name)
    end
  end

  @spec all() :: [model()]
  @spec all(GenServer.server()) :: [model()]
  def all(server \\ __MODULE__), do: GenServer.call(server, :all)

  @spec fetch(String.t()) :: {:ok, model()} | :error
  @spec fetch(String.t(), GenServer.server()) :: {:ok, model()} | :error
  def fetch(id, server \\ __MODULE__), do: GenServer.call(server, {:fetch, id})

  @spec default() :: model()
  @spec default(GenServer.server()) :: model()
  def default(server \\ __MODULE__), do: GenServer.call(server, :default)

  @impl GenServer
  def init(options) do
    models = load_models(options)
    {:ok, %{models: models, by_id: Map.new(models, &{&1.id, &1})}}
  end

  @impl GenServer
  def handle_call(:all, _from, state), do: {:reply, state.models, state}

  def handle_call({:fetch, id}, _from, state) do
    {:reply, Map.fetch(state.by_id, id), state}
  end

  def handle_call(:default, _from, state) do
    model =
      Enum.find(state.models, &(&1.id == Settings.preferred_model())) ||
        Enum.find(state.models, & &1.is_default) || List.first(state.models)

    {:reply, model, state}
  end

  defp load_models(options) do
    case Keyword.fetch(options, :models) do
      {:ok, models} ->
        normalize_or_fallback(models)

      :error ->
        discover_models(options)
    end
  end

  defp discover_models(options) do
    case discovery(options).discover(options) do
      {:ok, models} ->
        normalize_or_fallback(models)

      :error ->
        Logger.warning("Codex model discovery failed; using the Terra fallback")
        @fallback
    end
  end

  defp discovery(options),
    do: Keyword.get_lazy(options, :discovery, fn -> CodexChat.adapter(:model_discovery) end)

  # The id is checked before the shape, so a malformed entry for a model the catalog does not offer is ignored
  # rather than emptying the catalog. A malformed offered entry, or no offered entry, falls back to Terra.
  defp normalize_or_fallback(models) when is_list(models) do
    normalized_models =
      models
      |> Enum.filter(&offered_entry?/1)
      |> normalize_all()

    case normalized_models do
      {:ok, [_first | _rest] = normalized} ->
        Enum.uniq_by(normalized, & &1.id)

      _invalid_or_empty ->
        Logger.warning("Codex returned no valid picker models; using the Terra fallback")
        @fallback
    end
  end

  defp normalize_or_fallback(_models) do
    Logger.warning("Codex returned no valid picker models; using the Terra fallback")
    @fallback
  end

  defp offered_entry?(model) do
    is_map(model) and
      model
      |> value(:id)
      |> ModelAccess.offered?()
  end

  defp normalize_all(models) do
    outcome =
      Enum.reduce_while(models, {:ok, []}, fn model, {:ok, result} ->
        case normalize(model) do
          {:ok, normalized_model} -> {:cont, {:ok, [normalized_model | result]}}
          :error -> {:halt, :error}
        end
      end)

    case outcome do
      {:ok, result} -> {:ok, Enum.reverse(result)}
      :error -> :error
    end
  end

  defp normalize(model) when is_map(model) do
    id = value(model, :id)
    display_name = value(model, :display_name)
    default_effort = value(model, :default_reasoning_effort)
    supported_efforts = value(model, :supported_reasoning_efforts)
    is_default = value(model, :is_default, false)

    if valid_text?(id) and valid_text?(display_name) and default_effort in @efforts and
         is_list(supported_efforts) and supported_efforts != [] and
         Enum.all?(supported_efforts, &(&1 in @efforts)) and default_effort in supported_efforts and
         is_boolean(is_default) do
      {:ok,
       %{
         id: id,
         display_name: display_name,
         default_reasoning_effort: default_effort,
         supported_reasoning_efforts: supported_efforts,
         is_default: is_default
       }}
    else
      :error
    end
  end

  defp value(map, key, default \\ nil) do
    Map.get(map, key, Map.get(map, Atom.to_string(key), default))
  end

  defp valid_text?(value), do: is_binary(value) and byte_size(value) in 1..128
end
