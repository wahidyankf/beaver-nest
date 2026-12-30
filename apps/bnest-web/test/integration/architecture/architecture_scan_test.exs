defmodule BnestApp.ArchitectureScanTest do
  use ExUnit.Case, async: true

  alias BnestApp.ArchitectureScan

  # A planted file is a source the scan reads as if it lay under lib/, so each violation is shown
  # without editing the real tree. The planted paths sit outside lib/bnest_app/, so the core-module
  # rule (L3) does not apply to them.
  defp planted(module, body) do
    source = """
    defmodule #{module} do
    #{body}
    end
    """

    {"lib/planted/" <> Macro.underscore(module) <> ".ex", Code.string_to_quoted!(source)}
  end

  defp l2_references(violations) do
    for %{rule: :l2, ref: ref, fun: fun} <- violations, do: {ref, fun}
  end

  test "an empty source set fails instead of passing without checking anything" do
    assert_raise ArgumentError, ~r/no lib sources/, fn -> ArchitectureScan.violations_in([]) end
  end

  test "a domain module that reads the wall clock breaks L2" do
    for {ref, fun, call} <- [
          {DateTime, :utc_now, "DateTime.utc_now()"},
          {NaiveDateTime, :utc_now, "NaiveDateTime.utc_now()"},
          {Date, :utc_today, "Date.utc_today()"},
          {System, :system_time, "System.system_time()"},
          {System, :os_time, "System.os_time()"}
        ] do
      violations =
        ArchitectureScan.violations_in([
          planted("BnestApp.Planted.Domain.Clock", "  def now, do: #{call}")
        ])

      assert {ref, fun} in l2_references(violations),
             "expected L2 for #{call}, got: " <> ArchitectureScan.format(violations)
    end
  end

  test "a domain module that reads the application env breaks L2" do
    for call <- [
          "Application.get_env(:bnest_app, :planted)",
          "Application.fetch_env!(:bnest_app, :planted)",
          "Application.fetch_env(:bnest_app, :planted)"
        ] do
      violations =
        ArchitectureScan.violations_in([
          planted("BnestApp.Planted.Domain.Config", "  def value, do: #{call}")
        ])

      assert Enum.any?(l2_references(violations), fn {ref, _fun} -> ref == Application end),
             "expected L2 for #{call}, got: " <> ArchitectureScan.format(violations)
    end
  end

  test "a pure domain module passes every rule" do
    violations =
      ArchitectureScan.violations_in([
        planted("BnestApp.Planted.Domain.Pure", "  def double(value), do: value * 2")
      ])

    assert violations == [], ArchitectureScan.format(violations)
  end
end
