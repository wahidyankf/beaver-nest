---
description: Indexes canonical agent and skill sources and repository tool policy
when_to_use: Use when locating canonical definitions or the repository-owned tool endpoint
---

# Canonical Agent Directory

- The root [`agents/`](../agents/) directory contains canonical agent definitions, each declaring only a portable
  `tier`.
- `skills/` contains canonical skill definitions, read directly by Muse, Codex, OpenCode, and
  Command Code. Claude Code reads only its generated `.claude/skills/` routes.
- The `agents/<id>/AGENT.md` adapters under this directory are generated on each machine, ignored by Git, and read as
  project subagents only by Muse. No other harness reads that tree: Claude Code reads `.claude/agents/`, Codex
  `.codex/agents/*.toml`, OpenCode `.opencode/agents/`, Command Code `.commandcode/agents/`, and Pi `.pi/agents/`. The
  generated `model:` and `effort:` values are the committed tier mapping, or the machine's local override, rendered
  from the canonical `tier`, never authored content.
- [`agent-policy.json`](agent-policy.json) declares protected and permitted paths for the repository-owned
  [`agent-policy-hook.sh`](../scripts/agent-policy-hook.sh), which Pi also calls through
  `.pi/extensions/agent-policy.js`, and OpenCode through
  [`.opencode/plugins/agent-policy.ts`](../.opencode/plugins/agent-policy.ts). Security and resource obligations
  remain in governance.

See the [harness contract](../repo-governance/conventions/coding-harness-contract.md) for canonical routing.
