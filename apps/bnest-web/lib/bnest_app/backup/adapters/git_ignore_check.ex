defmodule BnestApp.Backup.Adapters.GitIgnoreCheck do
  @moduledoc """
  `BnestApp.Backup.Ports.IgnoreCheck` through `git check-ignore`, which applies every
  ignore rule of the repository at `repository_root`.
  """

  @behaviour BnestApp.Backup.Ports.IgnoreCheck

  @impl BnestApp.Backup.Ports.IgnoreCheck
  def new, do: %{adapter: __MODULE__}

  @impl BnestApp.Backup.Ports.IgnoreCheck
  def ignored?(_check, repository_root, relative_path) do
    # The command inherits the operator environment on purpose (PATH and the tool config). It passes
    # no secret as an argument or variable.
    case System.cmd("git", ["-C", repository_root, "check-ignore", "-q", relative_path]) do
      # credo:disable-for-previous-line Credo.Check.Warning.LeakyEnvironment
      {_output, 0} -> true
      {_output, _status} -> false
    end
  end
end
