defmodule BnestApp.Backup.Domain.ConfigLocation do
  @moduledoc """
  Where a run finds the backup configuration file and the repository root.

  The configuration file is `BNEST_BACKUP_CONFIG`, else the `:backup_config_path` setting, else
  the default. The repository root is the `:backup_repository_root` setting, else
  `BNEST_REPOSITORY_ROOT`, else the default. Test configuration sets the root setting, and it must
  win over the deployment variable that names the permanent checkout.

  Pure: the adapter reads the variable and the setting, and passes them in with the default.
  The default is a function, so it is computed only when nothing else is set.
  """

  @spec config_path(map(), String.t() | nil, (-> String.t())) :: String.t()
  def config_path(env, setting, default) when is_map(env) and is_function(default, 0) do
    Map.get(env, "BNEST_BACKUP_CONFIG") || setting || default.()
  end

  @spec repository_root(map(), String.t() | nil, (-> String.t())) :: String.t()
  def repository_root(env, setting, default) when is_map(env) and is_function(default, 0) do
    setting || Map.get(env, "BNEST_REPOSITORY_ROOT") || default.()
  end
end
