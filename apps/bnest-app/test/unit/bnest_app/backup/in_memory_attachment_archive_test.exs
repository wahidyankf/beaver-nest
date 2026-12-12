defmodule BnestApp.Backup.InMemoryAttachmentArchiveTest do
  # The in-memory double runs the shared contract, so the unit layer's stand-in behaves as the file adapter does.
  use BnestApp.Test.Contracts.AttachmentArchiveContract, async: false

  alias BnestApp.Test.InMemory.AttachmentArchive, as: Double

  @spec fixture(term()) :: term()
  def fixture(_context) do
    archive = Double.install(clock: 1_000)

    %{
      archive: archive,
      deadline: 61_000,
      past_deadline: 500,
      live_root: Double.live_root(),
      destination: "/in-memory/destination",
      previous_dir: "/in-memory/previous-attachments",
      other_filesystem_dir: "/other-fs/previous-attachments",
      put_file: &Double.put_file(archive, &1, &2),
      put_link: &Double.put_link(archive, &1, &2),
      put_dir: &Double.put_dir(archive, &1),
      chmod: &Double.chmod(archive, &1, &2),
      fail_read: &Double.fail_read(archive, &1),
      vanish_on_copy: &Double.vanish_on_copy(archive, &1),
      same_file?: &Double.same_file?(archive, &1, &2),
      mode_of: &Double.mode_of(archive, &1),
      exists?: &Double.exists?(archive, &1),
      dir?: &Double.dir?(archive, &1),
      remove: &Double.remove(archive, &1),
      link_failure: fn reason ->
        Double.fail_links(archive, reason)
        archive
      end,
      put_special: &Double.put_special(archive, &1)
    }
  end
end
