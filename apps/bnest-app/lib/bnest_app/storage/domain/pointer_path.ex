defmodule BnestApp.Storage.Domain.PointerPath do
  @moduledoc """
  Which storage pointer file a run reads. `BNEST_STORAGE_CONFIG` wins, then the
  `:storage_config_path` application setting, then the default.

  Pure: the adapter reads the variable and the setting, and passes them in with the default.
  The default is a function, so it is computed only when nothing else is set.
  """

  @spec resolve(map(), String.t() | nil, (-> String.t())) :: String.t()
  def resolve(env, setting, default) when is_map(env) and is_function(default, 0) do
    Map.get(env, "BNEST_STORAGE_CONFIG") || setting || default.()
  end
end
