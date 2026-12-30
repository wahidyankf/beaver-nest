# libs

Shared libraries that applications import. An application never imports another application, and a library never
imports an application.

Each library is a real Nx project named after its folder. It has a `project.json`, a `tsconfig.json` when it holds code,
and a README.

- [ts-test-support](ts-test-support/README.md): TypeScript. Shared end-to-end support, the stale test-data
  sweep, the Codex fixture runner, and shared fixtures.
