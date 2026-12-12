[
  import_deps: [:phoenix],
  plugins: [Phoenix.LiveView.HTMLFormatter],
  inputs: [
    "*.{heex,ex,exs}",
    "{config,lib,test,.credo}/**/*.{heex,ex,exs}",
    "priv/sqlite_repo/migrations/*.exs"
  ]
]
