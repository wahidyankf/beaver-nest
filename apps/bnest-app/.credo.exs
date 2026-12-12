%{
  configs: [
    %{
      name: "default",
      requires: [".credo/checks/unit_hermeticity.ex"],
      checks: %{
        extra: [
          {BnestApp.Credo.Checks.UnitHermeticity,
           [
             files: %{included: ["test/unit/**/*.{ex,exs}"]}
           ]},
          {Credo.Check.Readability.Specs, []},
          {Credo.Check.Warning.UnsafeToAtom, []},
          {Credo.Check.Warning.LeakyEnvironment, []},
          {Credo.Check.Warning.MixEnv, []}
        ]
      }
    }
  ]
}
