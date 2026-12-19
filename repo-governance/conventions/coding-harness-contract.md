# Coding-Harness Contract

Every declared harness receives the same repository-owned rules, skills, deterministic Nx routes, custom-agent intent,
safety constraints, and required MCP capabilities. Native enforcement follows the exceptions under
[Codex](#codex), [Pi](#pi), and [Session Coordination](coding-harness-contract/001-session-coordination.md). Vendor
system prompts, built-in tools, models, credentials, local memory, plugins, and approval interfaces remain outside this
equality claim.

Matching file names, paths, or counts is not sufficient. Parity means that each harness reaches the same effective
canonical content and that every native adapter preserves the canonical semantics without adding instructions or
weakening restrictions.

## Required Parity

- **Rules**: Every harness reaches the normalized root `AGENTS.md` body and no additional always-on repository
  instruction.
  - Proof: Exact Claude import, canonical-content digest, and rejection of competing instruction sources.
- **Skills**: Every canonical skill, including its complete supporting-resource bundle, is available in every declared
  harness.
  - Proof: One-to-one adapter coverage where required, exact description and route, and a digest of `SKILL.md` plus
    every supporting file.
- **Agents**: Every canonical agent is available in every declared harness with the same prompt intent and safety
  boundary.
  - Proof: One-to-one native adapter coverage, exact canonical route, prompt digest, and equivalent identity, mode,
    tier, capabilities, constraints, dispatches, and native permissions.
- **Required capabilities**: Every declared harness declares the same credential-free repository capability.
  - Proof: Semantic comparison of the executable vector and working-directory behaviour rather than raw vendor syntax.

An adapter fails parity when it is missing, stale, extra, malformed, routes to the wrong canonical source, copies or
extends canonical instructions, changes effective content, or weakens a required capability or deny. Adding, renaming,
changing, or removing a canonical skill or agent therefore requires all affected committed harness adapters and
deterministic fixtures in the same change. Generated agent adapters are regenerated locally and never committed.

Follow the [harness propagation](../workflows/quality/harness-propagation.md) workflow for the canonical edit, adapter
reconciliation, enforcement impact, verification, and recovery procedure.

## Committed and Machine-Local

Agent adapters are generated on each machine and never committed; instruction and skill adapters stay committed. A
person may bind models and efforts in an ignored local override. The rules, the Pi profile, and the guard are in
[Machine-Local Adapters](coding-harness-contract/002-machine-local-adapters.md).

## Canonical Sources

- `AGENTS.md` is the only project-rule body. Root `CLAUDE.md` must contain only `@AGENTS.md` apart from a UTF-8 BOM,
  line-ending differences, or surrounding blank lines.
- `.agents/skills/<name>/SKILL.md` and every regular supporting file below that skill directory form one canonical skill
  bundle.
- `agents/<name>.md` is the only full custom-agent prompt and semantic capability source.
- The required committed MCP capability is the credential-free `pnpm exec nx mcp` executable vector rooted at the
  workspace.

Adapters must route to these sources without copying, extending, or weakening them. Claude skill routes under
`.claude/skills/` mirror each canonical skill description and contain only the fixed canonical route. Native agent
coverage follows each declared profile and the [session-coordination
exception](coding-harness-contract/001-session-coordination.md).

## Codex

Codex reads `AGENTS.md` and `.agents/skills/` natively. Its agent adapter carries each agent's identity, canonical
route, and tier-mapped model, but Codex has no per-agent tool permission or dispatch allowlist, so capabilities,
constraints, and dispatch limits bind only through canonical text. `.codex/config.toml` enables multi-agent work; its
`nx-mcp` entry stays but is not reconciled.

## Pi

Pi has no web tool, so no agent that states the `network` grant is rendered for it, and it has no per-agent permissions,
as under [Codex](#codex). This repository declares no `.pi/mcp.json`, so Pi has no `nx-mcp` binding.

## Muse

Muse discovers subagents only as `.agents/agents/<id>/AGENT.md`, never under `.muse/agents/`. Adapters carry tier-mapped
model and effort and are read by no other harness.

## Instruction Boundary

The initial contract permits only root `AGENTS.md` and its exact Claude import. Nested `AGENTS.md`,
`AGENTS.override.md`, additional `CLAUDE.md`, `.claude/rules/**/*.md`, and nonempty OpenCode `instructions` arrays are
prohibited until the contract explicitly defines equivalent routing.

`CLAUDE.local.md`, user-global configuration, vendor caches, generated trees, worktrees, links, credentials, and runtime
data are local concerns and do not enter parity inspection.

## Deterministic Enforcement

Reconcile effective content with:

```sh
./hippo run --class ephemeral --resource-tier standard --disk-path . -- ./rhino harness adapters validate
```

`repo-config.yml` declares the harness roster, adapter contracts, and capability mappings; this convention states only
the parity requirement. The parity validator is read-only, network-free, process-free,
path-contained, and deterministic. It normalizes only a UTF-8 BOM and CRLF/LF, sorts records ordinally, hashes canonical
content with SHA-256, and fails on missing, extra, stale, malformed, content-divergent, or semantically weaker committed
adapters. It does not report a missing or stale generated agent adapter.

Runtime discovery smoke checks remain separate.

Use the [harness parity verification workflow](../workflows/quality/harness-parity-verification.md) to record an
evidence-backed audit without changing the contract.

## Repository Policy

The Claude Code, Command Code, and Muse hooks and the OpenCode plugin invoke
[`scripts/agent-policy-hook.sh`](../../scripts/agent-policy-hook.sh) for this checkout. Pi does so through its
[extension](coding-harness-contract/002-machine-local-adapters.md#pi). A binding is named here only where a tracked
hook, plugin, or extension invokes the endpoint. Claude Code, OpenCode, and Command Code cross-repository operations
use neutral destination routing. OpenCode Serena registration is deferred; Claude Code and Command Code retain semantic
integration. Serena and new routing are deferred for Codex. Protected paths:
[`.agents/agent-policy.json`](../../.agents/agent-policy.json); semantic indexing exclusions use the tracked
[Serena project config](../../.serena/project.yml). Shared MCP and capture integrations remain user-global.
