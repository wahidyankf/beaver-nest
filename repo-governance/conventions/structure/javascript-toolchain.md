---
description: >-
  One JavaScript and TypeScript toolchain for every project: pnpm for packages, mise for the Node.js version, strict
  oxlint for linting, and oxfmt for formatting, with the tools that remain.
when_to_use: >-
  Use when setting up or reviewing the Node.js package manager, Node.js version, lint, or format of this repository, or
  when a rule, gate, or document names one of these tools.
---

# JavaScript Toolchain Convention

Every JavaScript and TypeScript project in this repository uses the same four tools: the `bnest-app` browser bundle
and its Vitest tests, the release tooling, the two Playwright suites, and the contributor tooling. Other tools run only
where these four cannot check, per Remaining Tools in module 003.

| Concern         | Standard | Retired                   |
| --------------- | -------- | ------------------------- |
| Package manager | pnpm     | npm, Yarn                 |
| Node.js version | mise     | Volta, nvm, fnm, `.nvmrc` |
| Linting         | oxlint   | ESLint, Biome             |
| Formatting      | oxfmt    | Prettier, Biome           |

Volta is retired because it is unmaintained. Each rule states its reason, what shows it followed, and what shows it
violated. Exact pins live in `package.json`, `.mise.toml`, and `pnpm-workspace.yaml`.

This is an adopted copy of the [catalog convention][catalog-convention], at the path the catalog uses, so
[`check-js-toolchain.mjs`](../../../scripts/check-js-toolchain.mjs) stays identical to the catalog copy except for the
retirement command, which runs behind the `./hippo` boundary. Its test differs from the catalog's only in that command,
with its line wrapping, and in bracket access to environment keys, which `noPropertyAccessFromIndexSignature` in this
repository's compiler options requires.

## Modules

Read every ordered module below. Together they hold the complete rules.

1. [Package Manager and Node.js](javascript-toolchain/001-package-manager-and-node.md): rules 1 to 6.
2. [Linting and Formatting](javascript-toolchain/002-linting-and-formatting.md): rules 7 to 10 and 13.
3. [Remaining Tools, Docker, and Teaching](javascript-toolchain/003-remaining-tools-docker-and-teaching.md): rules 11,
   12, 14, and 15.
4. [Enforcement](javascript-toolchain/004-enforcement.md): the disposition of every rule.

## Related

- [Stack Packs](stack-packs.md)
- [JavaScript Standards](../../development/quality/stacks/javascript-standards.md)
- [Gate Inventory](../../development/quality/gate-inventory.md)

[catalog-convention]: https://github.com/wahidyankf/ose-rules/blob/b8197ed09ffa30ba2cd4d8e240b6f9bca8f8e4f5/repo-governance/conventions/structure/javascript-toolchain.md
