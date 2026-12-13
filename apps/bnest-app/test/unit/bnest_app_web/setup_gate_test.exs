defmodule BnestAppWeb.SetupGateTest do
  @moduledoc """
  Unit test for the open-setup gate. The setup page answers only while identity cutover is
  on and no account exists, and answers not found otherwise. It runs the real plug over an
  in-memory identity store.
  """

  use ExUnit.Case, async: false

  import Plug.Test

  alias BnestApp.Identity
  alias BnestApp.Test.InMemory.IdentityStore, as: InMemoryIdentityStore
  alias BnestAppWeb.UserAuth

  @username "test-user-setup-gate"
  @password "Synthetic Password 123!"

  setup do
    previous = Application.fetch_env!(:bnest_app, :identity_cutover_enabled)
    on_exit(fn -> Application.put_env(:bnest_app, :identity_cutover_enabled, previous) end)
    start_supervised!({Identity, store: InMemoryIdentityStore.start()})

    :ok
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/authentication.feature: Setup opens only with cutover on and no account yet
  test "Setup opens only while identity cutover is on and no account exists" do
    Application.put_env(:bnest_app, :identity_cutover_enabled, true)

    open = UserAuth.require_open_setup(conn(:get, "/setup"), [])
    refute open.halted

    Application.put_env(:bnest_app, :identity_cutover_enabled, false)

    closed_by_cutover = UserAuth.require_open_setup(conn(:get, "/setup"), [])
    assert closed_by_cutover.halted
    assert closed_by_cutover.status == 404

    Application.put_env(:bnest_app, :identity_cutover_enabled, true)

    {:ok, _accounts} =
      Identity.bootstrap([
        %{"username" => @username, "password" => @password, "roles" => ["admin"]}
      ])

    closed_by_account = UserAuth.require_open_setup(conn(:get, "/setup"), [])
    assert closed_by_account.halted
    assert closed_by_account.status == 404
  end
end
