# Software Development Stacks

This page maps each project to the stacks its code uses. The machine-readable source is the
`extensions.software-development` inventory in [`repo-config.yml`](../../repo-config.yml). Commands and test layers stay
in each project's README.

## Projects

- **[bnest-web](../../apps/bnest-web/README.md)**
  - Kind: app
  - Stacks: Elixir, Phoenix LiveView, JavaScript, TypeScript
- **[bnest-web-be-e2e](../../apps/bnest-web-be-e2e/README.md)**
  - Kind: app
  - Stacks: TypeScript
- **[bnest-web-fe-e2e](../../apps/bnest-web-fe-e2e/README.md)**
  - Kind: app
  - Stacks: TypeScript
- **[ts-test-support](../../libs/ts-test-support/README.md)**
  - Kind: library
  - Stacks: TypeScript
- **[rhino-consumer](../../scripts/rhino-consumer/README.md)**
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
hexagonal architecture. [Hexagonal architecture](../explanation/hexagonal-architecture.md) explains how `bnest-web`
applies the last one.
