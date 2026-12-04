# Canonical Change

[Harness Propagation](../harness-propagation.md) runs this, with no ledger, whenever repository-owned rules, skills,
custom agents, required harness capabilities, or their adapters are added, changed, renamed, or removed. The goal is one
canonical edit with complete parity across the harnesses the contract declares—not independently maintained workflows.

## Prerequisites

- Read the [coding-harness contract](../../../conventions/coding-harness-contract.md).
- Keep credentials, user-global configuration, local memory, and generated vendor state out of the repository.
- A rule change runs [rules propagation](../rules-propagation.md) first; this never starts it.
- Check current official vendor documentation before changing a native adapter schema; do not infer fields from another
  harness.

## Procedure

Step 1 edits Markdown the session writes. Steps 2 and 3 change configuration and code, so `swe-developer` makes those
edits, per [SWE Delegation](../../../conventions/swe-delegation.md).

### 1. Classify the canonical change

Choose every affected concern, then edit its canonical source before any adapter:

- **Rules:** edit root `AGENTS.md`. Keep root `CLAUDE.md` as the exact `@AGENTS.md` import. Do not add nested or
  harness-specific instruction files unless the convention and validator first define equivalent routing.
- **Skills:** edit the complete `.agents/skills/<name>/` bundle, including `SKILL.md` and supporting resources. The
  directory and frontmatter `name` must match.
- **Agents:** edit `agents/<name>.md`, including its prompt and semantic `tier`, `capabilities`, and `constraints`.
- **Required capabilities:** define the credential-free executable behaviour in the convention and validator before
  changing harness-native declarations.

### 2. Reconcile the adapters

For a skill, Codex and OpenCode use `.agents/skills/` natively. Generate exactly one Claude route at
`.claude/skills/<name>/SKILL.md`, with the exact canonical description and the skill route that `repo-config.yml`
declares.

Do not copy the skill body into the route. A description change regenerates the route; a rename or removal regenerates
the family and leaves no stale adapter.

For an agent, `./rhino harness adapters generate` writes one adapter per declared profile that can render it. These are
[machine-local](../../../conventions/coding-harness-contract/002-machine-local-adapters.md) and never committed. Each
contains only native identity, mode, tool/permission metadata, and the agent route that `repo-config.yml` declares.

Use a generated adapter from the same harness as the schema example. Translate canonical capabilities and denies into
that harness's strongest native controls; do not copy the canonical prompt, pin a provider model, append instructions,
or omit a restriction. If a new semantic capability has no validated mapping, extend the convention and grouped
`harness` declaration in `repo-config.yml` before claiming parity. A mapping Rhino cannot express is an upstream change.

For a required MCP capability, update every owned declaration together:

- Codex: `.codex/config.toml`;
- Claude Code: `.mcp.json`; and
- OpenCode: `opencode.json`.

Compare executable vectors and workspace behaviour, not vendor syntax. Never commit credentials or populated environment
values. Adding or removing a required capability also requires validator, specification, and fixture changes.

### 3. Update enforcement when the contract shape changes

A content-only change that retains names, descriptions, routes, semantics, and native schemas needs no validator or
configuration change. RHINO reads and hashes the canonical content dynamically.

When topology, accepted frontmatter, semantic capability mappings, native schema, finding behaviour, or capability
declarations change:

1. express it in `repo-config.yml`, and stop there if it can be declared;
2. otherwise change RHINO in [its own repository](https://github.com/wahidyankf/rhino), against its corpus, at the
   narrowest responsible layer;
3. release it, move `rhino.lock` to the new tag and digests, and prove the pin cold; and
4. update the consumer project README when what the gate checks changes.

### 4. Verify

Always run the deterministic repository gate uncached:

```sh
./hippo run --class ephemeral --resource-tier standard --disk-path . -- \
  npm exec -- nx run -p rhino-consumer -t test:repo --skipNxCache
```

If `repo-config.yml`, `rhino.lock`, the consumer project, or the push hook changed, also run the affected `test:quick`
targets and the consumer bootstrap suite required by the repository quality gates. Review findings by field and path;
matching counts alone are not proof.

## Recovery

Never weaken the validator or adapter restrictions merely to make the gate pass. Restore the missing canonical route or
adapter, correct the native semantic mapping, and rerun verification. If a harness cannot express or provide a required
capability, stop and document the capability gap; do not claim three-harness parity until the contract or
supported-harness set is explicitly changed.

## Outcome

The change is complete only when one canonical source remains, all required adapters are current, no stale or extra
source exists, deterministic content and semantic checks pass, relevant runtime discovery is still honest, and the diff
contains no local or sensitive data.
