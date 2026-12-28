# Software Development Stacks

This page maps each project to the stacks its code uses. The machine-readable source is the
`extensions.software-development` inventory in [`repo-config.yml`](../../repo-config.yml). Commands and test layers stay
in each project's README.

## Projects

- **[bnest-app](../../apps/bnest-app/README.md)**
  - Kind: app
  - Stacks: Elixir, Phoenix LiveView, JavaScript, TypeScript
- **[bnest-app-be-e2e](../../apps/bnest-app-be-e2e/README.md)**
  - Kind: app
  - Stacks: TypeScript
- **[bnest-app-fe-e2e](../../apps/bnest-app-fe-e2e/README.md)**
  - Kind: app
  - Stacks: TypeScript
- **[rhino-consumer](../../apps/rhino-consumer/README.md)**
  - Kind: tooling
  - Stacks: Nx
- **[public-safety](../../scripts/public-safety/README.md)**
  - Kind: tooling
  - Stacks: Shell
- **`scripts/`, `.github/scripts/`**
  - Kind: tooling
  - Stacks: Shell
- **the workspace root**
  - Kind: tooling
  - Stacks: Nx

## Standards

The command center holds the standards for these stacks, for type and boundary safety, for meaningful coverage, and for
hexagonal architecture. [Hexagonal architecture](../explanation/hexagonal-architecture.md) explains how `bnest-app`
applies the last one.
