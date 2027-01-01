defmodule BnestApp.Operations.Adapters.SystemReleaseEnvironment do
  @moduledoc """
  The `BnestApp.Operations.Ports.ReleaseEnvironment` of the running node: the deployment's
  `BNEST_RELEASE_REVISION`, `BNEST_DEPLOY_SLOT` and `BNEST_DEPLOY_PEER` environment
  variables, the local process registry, and a distribution ping of the peer node.
  """

  @behaviour BnestApp.Operations.Ports.ReleaseEnvironment

  @impl BnestApp.Operations.Ports.ReleaseEnvironment
  def new, do: %{adapter: __MODULE__}

  @impl BnestApp.Operations.Ports.ReleaseEnvironment
  def revision(_environment), do: System.get_env("BNEST_RELEASE_REVISION")

  @impl BnestApp.Operations.Ports.ReleaseEnvironment
  def slot(_environment), do: System.get_env("BNEST_DEPLOY_SLOT")

  @impl BnestApp.Operations.Ports.ReleaseEnvironment
  def peer(_environment), do: System.get_env("BNEST_DEPLOY_PEER")

  @impl BnestApp.Operations.Ports.ReleaseEnvironment
  def running?(_environment, name), do: Process.whereis(name) != nil

  @impl BnestApp.Operations.Ports.ReleaseEnvironment
  def peer_reachable?(_environment, peer) do
    # Node.ping/1 needs a node atom. The peer is operator configuration (BNEST_DEPLOY_PEER), not
    # request input; to_existing_atom would raise for an unseen peer instead of returning false.
    # Reported, not changed.
    # credo:disable-for-next-line Credo.Check.Warning.UnsafeToAtom
    node = String.to_atom(peer)
    Node.alive?() and Node.ping(node) == :pong
  end
end
