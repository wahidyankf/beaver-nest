defmodule BnestApp.Identity.Adapters.EndpointSessionNotifier do
  @moduledoc """
  The `BnestApp.Identity.Ports.SessionNotifier` over the web endpoint. Each live connection
  of a session subscribes to `"identity:<digest>"`, and a `"disconnect"` broadcast on that
  topic closes them.
  """

  @behaviour BnestApp.Identity.Ports.SessionNotifier

  @impl BnestApp.Identity.Ports.SessionNotifier
  @spec disconnect(String.t()) :: :ok
  def disconnect(session_digest) do
    endpoint().broadcast("identity:#{session_digest}", "disconnect", %{})
    :ok
  end

  # The web endpoint comes from the composition root, so this adapter names no web module.
  defp endpoint,
    do:
      :bnest_app
      |> Application.fetch_env!(BnestApp.Identity)
      |> Keyword.fetch!(:endpoint)
end
