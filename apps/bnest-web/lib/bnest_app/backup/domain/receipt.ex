defmodule BnestApp.Backup.Domain.Receipt do
  @moduledoc """
  The receipt a verified backup writes beside its artifact: which destination, schedule
  claim and run it belongs to, and the artifact's digest, size and independent proof. A
  receipt names its artifact by basename only and its destination by ID only, so it carries
  no private path. Retention keeps only artifacts a valid receipt owns.
  """

  @scope "bnest-production-backups-v1"
  @required_keys ~w(
    schemaVersion ownershipScope destinationId scheduleKey claimKind claimKey scheduledFor runId
    scheduleRevision createdAt sourceGeneration artifactBasename artifactSha256 artifactBytes quickCheck
    schemaVersions logicalProofSha256
  )

  # Written by backups that copy chat photos. Older receipts have neither key. A receipt carries exactly one of three
  # shapes: both photo counts (every photo was copied), the incomplete flag with a closed reason (the photos were not
  # copied and the database backup still is), or neither (a legacy receipt).
  @attachment_keys ~w(attachmentFiles attachmentBytes)
  @incomplete_key "attachmentsIncomplete"
  @incomplete_reasons ~w(io_failed timeout)

  # The photo folder a backup writes beside its artifact: strict names only, so retention never matches another file.
  @attachments_dir_pattern ~r/\Abnest-prod-\d{8}T\d{6}Z-[A-Za-z0-9_-]+\.attachments(\.partial)?\z/
  @owner_pattern ~r/\A[0-9a-f]{64}\z/
  @photo_pattern ~r/\A[0-9a-f]{32}\.(png|jpg|gif|webp)\z/

  @spec valid?(map(), String.t()) :: boolean()
  def valid?(receipt, destination_id) when is_map(receipt) do
    valid_shape?(receipt) and valid_owner?(receipt, destination_id) and
      valid_artifact?(receipt) and valid_proof?(receipt)
  end

  def valid?(_receipt, _destination_id), do: false

  @doc "The receipt's path, beside the artifact at `artifact_path`."
  @spec path(String.t()) :: String.t()
  def path(artifact_path), do: String.replace_suffix(artifact_path, ".sqlite3", ".receipt.json")

  @doc "The chat photo folder beside the artifact at `artifact_path`."
  @spec attachments_path(String.t()) :: String.t()
  def attachments_path(artifact_path),
    do: String.replace_suffix(artifact_path, ".sqlite3", ".attachments")

  @doc "Whether `name` is a photo folder name a backup writes (final or partial)."
  @spec attachments_dir_name?(term()) :: boolean()
  def attachments_dir_name?(name) when is_binary(name),
    do: Regex.match?(@attachments_dir_pattern, name)

  def attachments_dir_name?(_name), do: false

  @doc "Whether `name` is an owner folder name: the SHA-256 of an owner's id, in lowercase hexadecimal."
  @spec photo_owner_name?(term()) :: boolean()
  def photo_owner_name?(name) when is_binary(name), do: Regex.match?(@owner_pattern, name)
  def photo_owner_name?(_name), do: false

  @doc "Whether `name` is a photo file name: a 32-character id and a photo extension."
  @spec photo_name?(term()) :: boolean()
  def photo_name?(name) when is_binary(name), do: Regex.match?(@photo_pattern, name)
  def photo_name?(_name), do: false

  @doc "Whether the receipt carries the photo counts (a backup that copied photos)."
  @spec attachment_counts?(map()) :: boolean()
  def attachment_counts?(receipt), do: Map.has_key?(receipt, "attachmentFiles")

  @doc "The receipt of `claim`'s run, verified at `now` into `artifact` at `location`."
  @spec build(map(), map(), DateTime.t(), map()) :: term()
  def build(claim, location, %DateTime{} = now, artifact) do
    base = %{
      "schemaVersion" => 1,
      "ownershipScope" => @scope,
      "destinationId" => location.destination_id,
      "scheduleKey" => claim.schedule_key,
      "claimKind" => claim.claim_kind,
      "claimKey" => claim.claim_key,
      "scheduledFor" => nullable_iso(claim.scheduled_for),
      "runId" => claim.run_id,
      "scheduleRevision" => claim.schedule_revision,
      "createdAt" =>
        now
        |> DateTime.truncate(:second)
        |> DateTime.to_iso8601(),
      "sourceGeneration" => artifact.source_generation,
      "artifactBasename" => artifact.basename,
      "artifactSha256" => artifact.sha256,
      "artifactBytes" => artifact.bytes,
      "quickCheck" => artifact.quick_check,
      "schemaVersions" => artifact.schema_versions,
      "logicalProofSha256" => artifact.logical_proof_sha256
    }

    Map.merge(base, attachment_counts(artifact))
  end

  defp attachment_counts(%{attachment_files: files, attachment_bytes: bytes}),
    do: %{"attachmentFiles" => files, "attachmentBytes" => bytes}

  defp attachment_counts(%{attachment_incomplete: reason}),
    do: %{@incomplete_key => Atom.to_string(reason)}

  defp attachment_counts(_artifact), do: %{}

  defp valid_shape?(receipt) do
    keys = Map.keys(receipt)
    optional = Enum.filter(keys, &(&1 in [@incomplete_key | @attachment_keys]))

    Enum.sort(keys -- optional) == Enum.sort(@required_keys) and valid_attachment_counts?(receipt)
  end

  defp valid_attachment_counts?(receipt) do
    case {Map.has_key?(receipt, "attachmentFiles"), Map.has_key?(receipt, "attachmentBytes"),
          Map.has_key?(receipt, @incomplete_key)} do
      {false, false, false} ->
        true

      {true, true, false} ->
        count?(receipt["attachmentFiles"]) and count?(receipt["attachmentBytes"])

      {false, false, true} ->
        receipt[@incomplete_key] in @incomplete_reasons

      _mixed ->
        false
    end
  end

  defp count?(value), do: is_integer(value) and value >= 0

  defp valid_owner?(receipt, destination_id) do
    receipt["schemaVersion"] == 1 and receipt["ownershipScope"] == @scope and
      receipt["destinationId"] == destination_id
  end

  defp valid_artifact?(receipt) do
    is_binary(receipt["artifactBasename"]) and
      Path.basename(receipt["artifactBasename"]) == receipt["artifactBasename"] and
      valid_digest?(receipt["artifactSha256"]) and is_integer(receipt["artifactBytes"]) and
      receipt["artifactBytes"] > 0
  end

  defp valid_proof?(receipt) do
    receipt["quickCheck"] == "ok" and valid_digest?(receipt["logicalProofSha256"]) and
      valid_utc?(receipt["createdAt"])
  end

  defp valid_digest?(value), do: is_binary(value) and Regex.match?(~r/^[0-9a-f]{64}$/, value)

  defp valid_utc?(value) do
    match?({:ok, _instant, 0}, DateTime.from_iso8601(value))
  rescue
    FunctionClauseError -> false
  end

  defp nullable_iso(nil), do: nil

  defp nullable_iso(value) do
    value
    |> DateTime.truncate(:second)
    |> DateTime.to_iso8601()
  end
end
