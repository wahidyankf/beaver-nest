---
description: Which harness adapters are committed, which are generated on each machine, and what a person may override
when_to_use: Use when adding a harness profile, changing agent adapter handling, or when adapters are missing or stale
---

# Machine-Local Adapters

The [coding-harness contract](../coding-harness-contract.md) remains authoritative for parity.

## Committed and Generated

| Surface                                    | Where it lives                                 |
| ------------------------------------------ | ---------------------------------------------- |
| instruction adapter (`CLAUDE.md`)          | committed                                      |
| skill adapters (`.claude/skills/`)         | committed                                      |
| agent adapters, with catalog and checksums | generated on each machine and ignored by Git   |
| `repo-config.local.yml`                    | one person's models and efforts, never tracked |
| `agent-context.local.yml`                  | one machine's facts, never tracked             |

Generate with `./rhino harness adapters generate` after cloning and after a canonical agent or profile changes. A fresh
clone and a CI runner hold no agent adapter, so no check, link, or tool configuration may require one.

An existing checkout loses its formerly tracked adapters on the first pull past this change; generate them again.

## Local Override

Copy [the example](../../../repo-config.local.example.yml) to `repo-config.local.yml`. It may bind only a model and
effort per tier (`agent_tiers`), or per agent (`agents`, which may also move an agent to another declared tier).
Capabilities, constraints, dispatch lists, profiles, and gates stay committed, because a local change to them would
grant on one machine what review refused. A linked worktree without its own file reads the primary checkout's; that
file must not be writable by group or others.

Command Code pins no committed model. A person's override is the one place a model or effort may be bound for it.

## Pi

The `pi` profile writes `.pi/agents/`. Pi has no web tool, so agents that state the `network` grant are not rendered.
Like Codex it has no per-agent permissions, so each agent's limits bind through its canonical definition. Pi has no
built-in subagents; a generated adapter does not prove that Pi discovers it.

## Never Committed

The ignore entries do not stop a forced add. `scripts/check-tracked-paths.sh` refuses every protected path, local file,
and agent adapter in the Git index, before a commit and in the pull-request gate (gate `tracked-paths`). The adapter
validator also reports a tracked adapter or local file.

## Enforcement

The `tracked-paths` and `harness-adapters` gates refuse a tracked adapter or local file, and the validator checks the
tracked examples. That a machine's generated adapters are current is unenforced by decision: they exist on one machine
only, and the validator does not report a missing or stale one.
