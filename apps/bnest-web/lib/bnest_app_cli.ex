defmodule BnestAppCli do
  @moduledoc """
  The command-line inbound adapter: every `mix bnest.*` task classifies into this boundary,
  so a task may call only the context facades it lists.
  """

  use Boundary,
    deps: [
      BnestApp.Backup,
      BnestApp.Identity,
      BnestApp.Scheduler,
      BnestApp.Storage
    ]

  @doc """
  Rewrites `--name value` to `--name=value` for each string option in `strict`
  (the `OptionParser` `:strict` list), so a value that begins with `-` is read as
  that option's value instead of as further switches.

  Database generation ids are url-safe base64 and may begin with `-`, which
  `OptionParser` otherwise splits into a bare option plus unknown switches. A
  following argument that is one of the task's own switches is left alone, so a
  forgotten value (`--generation --dry-run`) is still refused as a usage error.
  """
  @spec join_option_values([String.t()], keyword(atom())) :: [String.t()]
  def join_option_values(arguments, strict) do
    switches = Enum.flat_map(strict, &switch_names/1)
    string_switches = for {name, :string} <- strict, do: switch_name(name)

    join_values(arguments, string_switches, switches)
  end

  defp join_values([option, value | rest], string_switches, switches) do
    if option in string_switches and String.starts_with?(value, "-") and
         not own_switch?(value, switches) do
      [option <> "=" <> value | join_values(rest, string_switches, switches)]
    else
      [option | join_values([value | rest], string_switches, switches)]
    end
  end

  defp join_values(arguments, _string_switches, _switches), do: arguments

  defp own_switch?(value, switches) do
    [name | _value] = String.split(value, "=", parts: 2)
    name in switches
  end

  defp switch_names({name, :boolean}),
    do: [switch_name(name), "--no-" <> dasherize(name)]

  defp switch_names({name, _type}), do: [switch_name(name)]

  defp switch_name(name), do: "--" <> dasherize(name)

  defp dasherize(name) do
    name
    |> Atom.to_string()
    |> String.replace("_", "-")
  end
end
