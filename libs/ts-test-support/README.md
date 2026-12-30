# ts-test-support

Shared TypeScript test code and fixtures for the Beaver Nest test suites. An application never imports another
application, so the code that the two end-to-end projects, and the app's operator tooling, all need lives here once.

## Contents

- `src/e2e/`: the end-to-end support both projects import. It holds the testing-control client, the test-runtime and
  leak audit, the test-instance path mirror, the browser and secondary environment filters, the backup repository and
  idle deletion helpers, the instance record reader, and the JSON object checks they share. The `*.test.mts` files
  beside them are part of this library.
- `src/cleanup/`: the stale test-data sweep. `apps/bnest-web/tools/test-data-cleanup.mjs` is a symlink to its
  entry module here, so the published operator command keeps its path.
- `src/codex/`: the deterministic Codex fixture runner, its hold and model helpers, and the canned replies that the
  app's tests and both end-to-end projects read.
- `fixtures/`: `test_instance_paths.json`, read by the Elixir parity test and the end-to-end path mirror, and
  `family_chat_previous_revision.json`, the frozen wire contract the browser suites replay.

## Targets

- `typecheck`: `tsc` over `tsconfig.json`, with the strictness of the end-to-end projects and JavaScript checking.
- `lint`: Oxlint with type-aware rules, denying every warning.
- `test:unit`: the Node unit tests of the moved files. Each test case runs here, once.
- `test:quick`: `typecheck`, `lint`, and `test:unit`, in that order.

The pull-request gate runs `test:quick` in its own job, `test-quick-ts-test-support`.

## Rules

- Each file has one copy. Consumers import from `libs/ts-test-support/src/`; they never copy a file.
- A moved file keeps the lint rules that applied at its old path. The path-scoped overrides in `.oxlintrc.json` name
  the new paths.
