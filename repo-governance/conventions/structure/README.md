# Structure Conventions

Conventions adopted from the shared software-development catalog that fix where stack artifacts live.

## Directory Map

- [Stack packs](stack-packs.md) fix where each stack's standard and skill live, the closed stack ID set, inheritance,
  and resolution.
- [Stack packs modules](stack-packs/README.md) hold the repository adapter template and the inventory extension.
- [JavaScript toolchain](javascript-toolchain.md) fixes pnpm, mise, strict oxlint, and oxfmt for every JavaScript and
  TypeScript project, and the checks that hold them.
- [JavaScript toolchain modules](javascript-toolchain/README.md) hold the ordered rules: the package manager and
  Node.js, linting and formatting, the remaining tools, and enforcement.
