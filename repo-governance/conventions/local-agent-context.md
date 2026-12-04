---
description: Keeps one machine's facts in an ignored, validated file that agents read through a listing command
when_to_use: Use when a task needs another repository, a notes folder, or another machine
---

# Local Agent Context

Facts about one machine that an agent needs live in `agent-context.local.yml` at the repository root. The file is
ignored by Git. `repo-config.yml` names it and its tracked [example](../../agent-context.local.example.yml). No tracked
file names a real path, host, or machine.

## What It Holds

| Key             | Holds                                                                                  |
| --------------- | -------------------------------------------------------------------------------------- |
| `projects_root` | optional: where this machine keeps projects                                            |
| `contexts`      | places: `name`, `when_to_use`, `path`, `access`, and optional `notes`, `hosts`         |
| `machines`      | dispatch targets: `name`, `when_to_use`, `ssh`, `path`, and optional `notes`, `hosts`, |
|                 | `hostname`                                                                             |

`ssh` is an alias that the machine's own SSH configuration resolves, never an address.

## Requirements

1. When a task needs another place or machine, run `./rhino context list` first. Do not open the file directly.
2. `context: none` means this machine declares nothing: ask the user, or do without. Never substitute a guess.
3. A non-zero exit means the file is invalid. Report what the message names; do not repair the file unasked.
4. Obey each entry's `when_to_use` and `access`. Never write to a `read_only` path. The entry reported as `self` is this
   machine.
5. Never commit the file, and never copy a value from it or from the listing into a commit, pull request, issue, log,
   or other published text.
6. [Remote dispatch](../development/resource-aware-development/003-remote-dispatch.md) takes its targets only from the
   listing's `machines`.

To start, copy the example, edit the copy, and keep it writable by its owner only. A linked worktree without its own
file reads the primary checkout's.

## Scope

This covers what an agent needs to know about a machine. It holds no secret, no run-time setting a program reads, and no
rule.

## Enforcement

The `tracked-paths` gate and the adapter validator refuse a staged or tracked context file, and the listing refuses an
invalid one. Reading the listing before guessing, obeying an entry, and keeping values unpublished are unenforced by
decision, because they depend on what a task needs and what a text means.

Adapted from the shared catalog's local-agent-context convention at commit `3fc68b4`.
