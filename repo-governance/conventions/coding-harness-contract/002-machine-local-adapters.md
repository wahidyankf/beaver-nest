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

## Generation Hooks

[`scripts/generate-local-adapters.sh`](../../../scripts/generate-local-adapters.sh) runs
`./rhino harness adapters generate --local` under one ephemeral HIPPO boundary. It never fails its caller: after a
refusal, an error, or 60 seconds it prints one warning that gives the manual command, and exits 0. It does nothing in
CI, or in a release: the release marks both the step that adds its build worktree and the build itself. These call it:

| Trigger            | Binding                                                                           |
| ------------------ | --------------------------------------------------------------------------------- |
| merge              | `.husky/post-merge`                                                               |
| branch checkout    | `.husky/post-checkout`                                                            |
| dependency install | the `prepare` script in `package.json`                                            |
| session start      | Claude Code, Codex, Command Code, and Muse hook settings; Pi and OpenCode plugins |

The Git hooks are not gate surfaces and judge nothing. `git pull --rebase` runs `post-merge` when it fast-forwards and
`post-checkout` before it replays local commits, so a pull that adds adapters can still leave them one commit behind.

`core.hooksPath` is relative, yet `git worktree add` from a checkout with active hooks still runs that checkout's
`post-checkout` inside the new worktree, against the new worktree's revision. The hooks therefore do nothing when the
revision has no script. A worktree added any other way generates at its dependency install.

A fixture proves what each binding runs; no live session has proven that a harness fires its session-start binding.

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

Pi loads project extensions only from the `.pi/` folder of the directory it starts in, so start it at the repository
root. `.pi/extensions/agent-policy.js` sends every tool call to the repository policy endpoint and refuses the call when
the endpoint cannot answer. It also refuses arguments that Pi's own tools do not declare, and `grep` with an including
glob.

## Never Committed

The ignore entries do not stop a forced add. `scripts/check-tracked-paths.sh` refuses every protected path, local file,
and agent adapter in the Git index, before a commit and in the pull-request gate (gate `tracked-paths`). The adapter
validator also reports a tracked adapter or local file.

The local files the guard refuses include these, each at the root and nested:

- `hippo.local.json`
- `.claude/settings.local.json` and `.commandcode/settings.local.json`
- `.commandcode/taste/**`
- `.serena/**`, except the tracked `.serena/project.yml` and `.serena/README.md`
- `.rhino-adapter-transaction-*/**`

A new ignored local file gets a root entry and a nested entry in `environment.staged` in `repo-config.yml`.

## Enforcement

The `tracked-paths` and `harness-adapters` gates refuse a tracked adapter or local file, and the validator checks the
tracked examples. The `local-adapters-tests` and `pi-agent-policy-tests` gates cover the hooks and the Pi
binding. That a machine's generated adapters are current is unenforced by decision: they exist on one machine only, and
the validator does not report a missing or stale one.
