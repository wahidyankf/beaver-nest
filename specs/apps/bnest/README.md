# Bnest Specifications

Bnest specifications are organized by application surface. `bnest-web` is the one production owner of every surface
below: it runs the unit and local-only integration adapters against the aggregate of every declared canonical root. Each
dedicated E2E project owns exactly one root and proves complete adapter coverage for it alone. Every scenario has
exactly one canonical root; the same scenario is never duplicated across roots.

- **[`web-be`](web-be/README.md)**
  - Owns: GraphQL, authentication/authorization at the server boundary, SQLite, Scheduler, Backup, push delivery,
    internal services
  - Aggregate adapters: `bnest-web`
  - E2E owner: `bnest-web-be-e2e`
- **[`web-fe`](web-fe/README.md)**
  - Owns: Routes and rendered UI, IndexedDB, connection status, reconnect orchestration, push UX, responsive behaviour,
    accessibility
  - Aggregate adapters: `bnest-web`
  - E2E owner: `bnest-web-fe-e2e`

## Directory Map

- [Backend](web-be/README.md) contains the backend architecture and behaviour specifications.
- [Frontend](web-fe/README.md) contains the frontend architecture and behaviour specifications.
