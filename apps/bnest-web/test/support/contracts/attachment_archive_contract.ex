defmodule BnestApp.Test.Contracts.AttachmentArchiveContract do
  @moduledoc """
  The behaviour every `BnestApp.Backup.Ports.AttachmentArchive` implementation shares: the live photo folder measured
  and staged into a backup, linked or copied, promoted, removed, inspected and listed. A test module uses this template
  and defines `fixture/1`, which takes the ExUnit context and returns a map with:

    * `archive`: the store handle under test;
    * `deadline`, `past_deadline`: a deadline a copy may still meet, and one already passed, on the archive's own clock;
    * `live_root`: the live photo folder the archive reads;
    * `destination`: an empty backup destination;
    * `previous_dir`: a folder on the live folder's filesystem that holds earlier photos;
    * `other_filesystem_dir`: a folder on another filesystem, where a hard link fails with `:exdev`;
    * `put_file.(path, bytes)`, `put_link.(path, target)`, `put_dir.(path)`, `chmod.(path, mode)`;
    * `fail_read.(path)`: the file cannot be read; `vanish_on_copy.(path)`: the file is gone when its copy starts;
    * `same_file?.(a, b)`, `mode_of.(path)`, `exists?.(path)`, `dir?.(path)`, `remove.(path)` (a file or folder);
    * `link_failure.(reason)`: a handle whose hard links fail with `reason`; `put_special.(path)`: a named pipe.

  Paths are absolute. Photos are `<owner>/<id>.<extension>`, owners are 64 lowercase hexadecimal characters.
  """

  use ExUnit.CaseTemplate

  @owner String.duplicate("a", 64)
  @other String.duplicate("b", 64)
  @photo String.duplicate("1", 32) <> ".png"
  @photo_two String.duplicate("2", 32) <> ".jpg"
  @partial_name "bnest-prod-20300518T190100Z-contract.attachments.partial"
  @final_name "bnest-prod-20300518T190100Z-contract.attachments"

  using do
    # The shared tests are defined inside each test module, so the contract's body is one quote.
    # credo:disable-for-next-line Credo.Check.Refactor.LongQuoteBlocks
    quote do
      import BnestApp.Test.Contracts.AttachmentArchiveContract,
        only: [
          owner: 0,
          other: 0,
          photo: 0,
          photo_two: 0,
          partial_name: 0,
          final_name: 0
        ]

      alias BnestApp.Backup.Ports.AttachmentArchive

      setup context do
        {:ok, f: fixture(context)}
      end

      test "stages each valid live photo under its owner, with the counts", %{f: f} do
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abc")
        f.put_file.(Path.join([f.live_root, owner(), photo_two()]), "wxyz")
        f.put_file.(Path.join([f.live_root, other(), photo()]), "q")
        partial = Path.join(f.destination, partial_name())

        assert {:ok, %{files: 3, bytes: 8}} =
                 AttachmentArchive.stage(f.archive, partial, nil, f.deadline)

        assert {:ok, %{files: 3, bytes: 8}} = AttachmentArchive.inspect_dir(f.archive, partial)
        assert f.exists?.(Path.join([partial, owner(), photo()]))
        assert f.exists?.(Path.join([partial, other(), photo()]))
      end

      test "an empty or missing live folder stages an empty folder", %{f: f} do
        partial = Path.join(f.destination, partial_name())

        assert {:ok, %{files: 0, bytes: 0}} =
                 AttachmentArchive.stage(f.archive, partial, nil, f.deadline)

        assert f.dir?.(partial)
        assert {:ok, %{files: 0, bytes: 0}} = AttachmentArchive.inspect_dir(f.archive, partial)
      end

      test "measures every valid live photo and reads an empty live folder as zero", %{f: f} do
        assert {:ok, %{files: 0, bytes: 0}} = AttachmentArchive.measure(f.archive, nil)
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abcd")
        f.put_file.(Path.join([f.live_root, "notes.txt"]), "ignored")
        assert {:ok, %{files: 1, bytes: 4}} = AttachmentArchive.measure(f.archive, nil)
      end

      test "skips names that are neither an owner folder nor a photo", %{f: f} do
        f.put_file.(Path.join([f.live_root, owner(), "notes.txt"]), "x")
        f.put_file.(Path.join([f.live_root, owner(), "short.png"]), "x")
        f.put_file.(Path.join([f.live_root, "not-an-owner", photo()]), "x")
        f.put_file.(Path.join([f.live_root, owner(), String.upcase(photo())]), "x")
        partial = Path.join(f.destination, partial_name())

        assert {:ok, %{files: 0, bytes: 0}} =
                 AttachmentArchive.stage(f.archive, partial, nil, f.deadline)

        assert {:ok, %{files: 0}} = AttachmentArchive.measure(f.archive, nil)
      end

      test "skips a symbolic link in place of an owner folder", %{f: f} do
        outside = Path.join(f.destination, "outside-owner")
        f.put_file.(Path.join(outside, photo()), "abc")
        f.put_link.(Path.join(f.live_root, owner()), outside)
        partial = Path.join(f.destination, partial_name())

        assert {:ok, %{files: 0, bytes: 0}} =
                 AttachmentArchive.stage(f.archive, partial, nil, f.deadline)

        refute f.exists?.(Path.join([partial, owner(), photo()]))
      end

      test "skips a symbolic link in place of a photo and keeps the real photos", %{f: f} do
        real = Path.join(f.destination, "real-photo")
        f.put_file.(real, "abc")
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "xy")
        f.put_link.(Path.join([f.live_root, owner(), photo_two()]), real)
        partial = Path.join(f.destination, partial_name())

        assert {:ok, %{files: 1, bytes: 2}} =
                 AttachmentArchive.stage(f.archive, partial, nil, f.deadline)

        refute f.exists?.(Path.join([partial, owner(), photo_two()]))
      end

      test "a photo that vanishes before its copy starts is skipped", %{f: f} do
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abc")
        f.put_file.(Path.join([f.live_root, owner(), photo_two()]), "xy")
        f.vanish_on_copy.(Path.join([f.live_root, owner(), photo()]))
        partial = Path.join(f.destination, partial_name())

        assert {:ok, %{files: 1, bytes: 2}} =
                 AttachmentArchive.stage(f.archive, partial, nil, f.deadline)

        refute f.exists?.(Path.join([partial, owner(), photo()]))
      end

      test "a photo that cannot be read fails the stage and leaves no partial folder", %{f: f} do
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abc")
        f.fail_read.(Path.join([f.live_root, owner(), photo()]))
        partial = Path.join(f.destination, partial_name())

        assert {:error, :io_failed} = AttachmentArchive.stage(f.archive, partial, nil, f.deadline)
        refute f.exists?.(partial)
      end

      test "a stage past its deadline stops with a timeout and leaves no partial folder", %{f: f} do
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abc")
        partial = Path.join(f.destination, partial_name())

        assert {:error, :timeout} =
                 AttachmentArchive.stage(f.archive, partial, nil, f.past_deadline)

        refute f.exists?.(partial)
      end

      test "a photo already in the previous folder is hard-linked, not copied", %{f: f} do
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abc")
        f.put_file.(Path.join([f.previous_dir, owner(), photo()]), "abc")
        partial = Path.join(f.destination, partial_name())

        assert {:ok, %{files: 1, bytes: 3}} =
                 AttachmentArchive.stage(f.archive, partial, f.previous_dir, f.deadline)

        assert f.same_file?.(
                 Path.join([f.previous_dir, owner(), photo()]),
                 Path.join([partial, owner(), photo()])
               )
      end

      test "a previous folder on another filesystem falls back to a copy", %{f: f} do
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abc")
        f.put_file.(Path.join([f.other_filesystem_dir, owner(), photo()]), "abc")
        partial = Path.join(f.destination, partial_name())

        assert {:ok, %{files: 1, bytes: 3}} =
                 AttachmentArchive.stage(f.archive, partial, f.other_filesystem_dir, f.deadline)

        refute f.same_file?.(
                 Path.join([f.other_filesystem_dir, owner(), photo()]),
                 Path.join([partial, owner(), photo()])
               )

        assert f.mode_of.(Path.join([partial, owner(), photo()])) == 0o600
      end

      test "a previous photo that the live folder no longer holds is not carried over", %{f: f} do
        f.put_file.(Path.join([f.live_root, owner(), photo_two()]), "xy")
        f.put_file.(Path.join([f.previous_dir, owner(), photo()]), "abc")
        partial = Path.join(f.destination, partial_name())

        assert {:ok, %{files: 1, bytes: 2}} =
                 AttachmentArchive.stage(f.archive, partial, f.previous_dir, f.deadline)

        refute f.exists?.(Path.join([partial, owner(), photo()]))
      end

      test "staged folders are owner-only: folders 0700, photos 0600", %{f: f} do
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abc")
        f.put_file.(Path.join([f.previous_dir, owner(), photo_two()]), "xy")
        f.put_file.(Path.join([f.live_root, owner(), photo_two()]), "xy")
        partial = Path.join(f.destination, partial_name())

        assert {:ok, %{files: 2}} =
                 AttachmentArchive.stage(f.archive, partial, f.previous_dir, f.deadline)

        assert f.mode_of.(partial) == 0o700
        assert f.mode_of.(Path.join(partial, owner())) == 0o700
        assert f.mode_of.(Path.join([partial, owner(), photo()])) == 0o600
        assert f.mode_of.(Path.join([partial, owner(), photo_two()])) == 0o600
      end

      test "promote renames the staged folder into place", %{f: f} do
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abc")
        partial = Path.join(f.destination, partial_name())
        final = Path.join(f.destination, final_name())
        {:ok, _counts} = AttachmentArchive.stage(f.archive, partial, nil, f.deadline)

        assert :ok = AttachmentArchive.promote(f.archive, partial, final)
        refute f.exists?.(partial)
        assert {:ok, %{files: 1, bytes: 3}} = AttachmentArchive.inspect_dir(f.archive, final)
      end

      test "remove refuses a symbolic link and any path outside the destination", %{f: f} do
        outside = Path.join(f.destination, "../outside-folder")
        f.put_dir.(outside)
        f.put_file.(Path.join(outside, photo()), "abc")
        link = Path.join(f.destination, final_name())
        f.put_link.(link, outside)

        assert {:error, :refused} = AttachmentArchive.remove(f.archive, link, f.destination)
        assert {:error, :refused} = AttachmentArchive.remove(f.archive, outside, f.destination)
        assert f.exists?.(Path.join(outside, photo()))
        assert f.exists?.(link)
      end

      test "remove deletes a staged folder inside the destination", %{f: f} do
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abc")
        partial = Path.join(f.destination, partial_name())
        {:ok, _counts} = AttachmentArchive.stage(f.archive, partial, nil, f.deadline)

        assert :ok = AttachmentArchive.remove(f.archive, partial, f.destination)
        refute f.exists?.(partial)
        assert :ok = AttachmentArchive.remove(f.archive, partial, f.destination)
      end

      test "inspect_dir refuses a missing, linked, unknown, special or folder-named photo", %{
        f: f
      } do
        partial = Path.join(f.destination, partial_name())
        assert {:error, :absent} = AttachmentArchive.inspect_dir(f.archive, partial)

        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abc")
        {:ok, _counts} = AttachmentArchive.stage(f.archive, partial, nil, f.deadline)
        f.put_file.(Path.join([partial, owner(), "notes.txt"]), "x")
        assert {:error, :invalid} = AttachmentArchive.inspect_dir(f.archive, partial)
        f.remove.(Path.join([partial, owner(), "notes.txt"]))

        f.put_dir.(Path.join([partial, owner(), photo_two()]))
        assert {:error, :invalid} = AttachmentArchive.inspect_dir(f.archive, partial)
        f.remove.(Path.join([partial, owner(), photo_two()]))

        f.put_special.(Path.join([partial, owner(), photo_two()]))
        assert {:error, :invalid} = AttachmentArchive.inspect_dir(f.archive, partial)
        f.remove.(Path.join([partial, owner(), photo_two()]))

        f.put_link.(
          Path.join([partial, owner(), photo_two()]),
          Path.join(f.destination, "elsewhere")
        )

        assert {:error, :invalid} = AttachmentArchive.inspect_dir(f.archive, partial)
      end

      test "inspect_dir accepts folders and photos in any mode, as a copy or a rehydrate leaves them",
           %{f: f} do
        partial = Path.join(f.destination, partial_name())
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abc")
        {:ok, _counts} = AttachmentArchive.stage(f.archive, partial, nil, f.deadline)
        f.chmod.(partial, 0o755)
        f.chmod.(Path.join(partial, owner()), 0o755)
        f.chmod.(Path.join([partial, owner(), photo()]), 0o644)

        assert {:ok, %{files: 1, bytes: 3}} = AttachmentArchive.inspect_dir(f.archive, partial)
      end

      test "a hard link that fails with any error falls back to a copy", %{f: f} do
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abc")
        f.put_file.(Path.join([f.previous_dir, owner(), photo()]), "abc")

        for reason <- [:enotsup, :eopnotsupp, :einval, :eacces, :emlink] do
          archive = f.link_failure.(reason)
          partial = Path.join(f.destination, "#{reason}-" <> partial_name())

          assert {:ok, %{files: 1, bytes: 3}} =
                   AttachmentArchive.stage(archive, partial, f.previous_dir, f.deadline)

          refute f.same_file?.(
                   Path.join([f.previous_dir, owner(), photo()]),
                   Path.join([partial, owner(), photo()])
                 )
        end
      end

      test "remove refuses a folder whose name is not a backup folder", %{f: f} do
        folder = Path.join(f.destination, "not-a-backup-folder")
        f.put_dir.(folder)
        f.put_file.(Path.join(folder, "keep.txt"), "x")

        assert {:error, :refused} = AttachmentArchive.remove(f.archive, folder, f.destination)
        assert f.exists?.(Path.join(folder, "keep.txt"))
      end

      test "sync flushes a staged folder and reports a missing one as io_failed", %{f: f} do
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abc")
        partial = Path.join(f.destination, partial_name())
        {:ok, _counts} = AttachmentArchive.stage(f.archive, partial, nil, f.deadline)

        assert :ok = AttachmentArchive.sync(f.archive, partial)

        assert {:error, :io_failed} =
                 AttachmentArchive.sync(
                   f.archive,
                   Path.join(f.destination, "missing-" <> partial_name())
                 )
      end

      test "an unreadable live owner folder fails the stage with io_failed and leaves no partial folder",
           %{f: f} do
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abc")
        owner_dir = Path.join(f.live_root, owner())
        f.fail_read.(owner_dir)
        partial = Path.join(f.destination, partial_name())

        try do
          assert {:error, :io_failed} =
                   AttachmentArchive.stage(f.archive, partial, nil, f.deadline)

          refute f.exists?.(partial)
        after
          # The owner folder is readable again, so the runtime root can be removed.
          f.chmod.(owner_dir, 0o700)
        end
      end

      test "measure leaves out the photos the previous folder already holds", %{f: f} do
        f.put_file.(Path.join([f.live_root, owner(), photo()]), "abc")
        f.put_file.(Path.join([f.live_root, owner(), photo_two()]), "xy")
        f.put_file.(Path.join([f.previous_dir, owner(), photo()]), "abc")

        assert {:ok, %{files: 2, bytes: 5}} = AttachmentArchive.measure(f.archive, nil)
        assert {:ok, %{files: 1, bytes: 2}} = AttachmentArchive.measure(f.archive, f.previous_dir)
      end

      test "photo_dirs names only the folders a backup writes", %{f: f} do
        f.put_dir.(Path.join(f.destination, "bnest-prod-20300518T190100Z-contract.attachments"))

        f.put_dir.(
          Path.join(f.destination, "bnest-prod-20300518T190100Z-contract.attachments.partial")
        )

        f.put_dir.(Path.join(f.destination, "other.attachments"))
        f.put_dir.(Path.join(f.destination, "bnest-prod-20300518T190100Z-contract.sqlite3"))

        assert AttachmentArchive.photo_dirs(f.archive, f.destination) == [
                 "bnest-prod-20300518T190100Z-contract.attachments",
                 "bnest-prod-20300518T190100Z-contract.attachments.partial"
               ]
      end
    end
  end

  @spec owner() :: String.t()
  def owner, do: @owner
  @spec other() :: String.t()
  def other, do: @other
  @spec photo() :: String.t()
  def photo, do: @photo
  @spec photo_two() :: String.t()
  def photo_two, do: @photo_two
  @spec partial_name() :: String.t()
  def partial_name, do: @partial_name
  @spec final_name() :: String.t()
  def final_name, do: @final_name
end
