defmodule BnestApp.Behaviour.UnitSupport do
  use ExBdd.Hooks

  alias BnestApp.Behaviour.TestIsolation.UnitAdapter
  alias BnestApp.Behaviour.UnitHomePageDriver
  alias BnestApp.Test.InMemory.ArtifactStore
  alias BnestApp.Test.InMemory.AttachmentArchive, as: InMemoryAttachmentArchive
  alias BnestApp.Test.InMemory.AttachmentStore
  alias BnestApp.Test.InMemory.BackupConfigStore
  alias BnestApp.Test.InMemory.CapacityProbe
  alias BnestApp.Test.InMemory.DatabaseSnapshot
  alias BnestApp.Test.InMemory.IgnoreCheck
  alias BnestApp.Test.InMemory.MessagePublisher
  alias BnestApp.Test.InMemory.PushSender
  alias BnestApp.Test.InMemory.ReleaseEnvironment
  alias BnestApp.Test.InMemory.RoomStore
  alias BnestApp.Test.InMemory.ScheduleStore

  # Every scenario, and every retry of one, starts with a fresh in-memory room store (which
  # also holds Push Notifications' subscriptions and deliveries), a fresh in-memory schedule
  # store, fresh Backup configuration, destination, snapshot, capacity and ignore doubles,
  # a fresh release environment that names no revision, slot or peer, no recorded publish and
  # no recorded push request: the unit layer's Family Chat, Push Notifications, Scheduler,
  # Backup and Operations adapters (config/test.exs).
  before_scenario context do
    # Behaviour flows dispatch through production clocks, so the store they install
    # is stamped with the scenario's own start time, as an unstamped install was
    # before the unit layer's in-memory stores stopped reading the system clock.
    RoomStore.install(now: DateTime.utc_now())
    ScheduleStore.install()
    BackupConfigStore.install()
    ArtifactStore.install()
    InMemoryAttachmentArchive.install()
    DatabaseSnapshot.install()
    AttachmentStore.install()
    CapacityProbe.install()
    IgnoreCheck.install()
    ReleaseEnvironment.install()
    :ok = MessagePublisher.forget_published()
    :ok = PushSender.forget_sent()

    context
    |> Map.put(:behaviour_driver, UnitHomePageDriver)
    |> UnitAdapter.prepare()
  end
end
