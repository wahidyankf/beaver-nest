---
description: >-
  Ordered continuation of JavaScript Toolchain Convention, covering the package manager and Node.js.
when_to_use: >-
  Use after the parent entrypoint routes to this ordered module.
---

# JavaScript Toolchain — Package Manager and Node.js

[Back to JavaScript Toolchain Convention](../javascript-toolchain.md)

**1.** A project declares its package manager in the `packageManager` field of `package.json`, as one exact pnpm
version.

Reason: a pinned manager makes every install run the same tool.

Followed when: the field reads `pnpm@` followed by one exact version, with no range.

Violated when: the field is absent, names another manager, or holds a range.

**2.** A project commits `pnpm-lock.yaml` and no other lockfile.

Reason: one lockfile records the versions every install uses.

Followed when: `pnpm-lock.yaml` is tracked and no `package-lock.json` or `yarn.lock` is tracked.

Violated when: `pnpm-lock.yaml` is missing, or another lockfile is tracked.

**3.** A project sets `minimumReleaseAge: 10080` in `pnpm-workspace.yaml`.

Reason: 10080 minutes is seven days, the floor for every version a project installs. A younger version installs only
under a recorded security waiver. The toolchain pins, pnpm, oxlint, oxlint-tsgolint, oxfmt, mise, and typescript, need
only be at least seven days old and free of known CVEs, as the owner directed on 2026-12-19. A later bump of one of them
is judged by that floor plus an advisory check.

Followed when: `pnpm-workspace.yaml` sets `minimumReleaseAge` to exactly `10080`, and each toolchain pin is at least
seven days old and clear of known CVEs.

Violated when: the key is absent or lower, a younger version installs without a recorded waiver, or a toolchain pin
fails the advisory check.

**4.** CI installs dependencies with `pnpm install --frozen-lockfile`, and each job that provisions the selected
mise-managed Node image retires that image's bundled `npm` and `npx` launchers and package tree directly after
provisioning it and directly before the install. The retirement validates the managed image and its launchers before
removal, keeps Node and pnpm, and fails the job when retirement or verification fails.

Reason: the bundled npm and npx are not in the project's pnpm lockfile, so the `js-audit` gate (`pnpm audit`) does not
cover their dependency tree.

Followed when: each CI install is the only command of its step: `pnpm install --frozen-lockfile`, with leading
`NAME=value` assignments, optionally behind `hippo run … --`, `corepack` (with or without a version), `nice`, `timeout`,
`env`, `sudo`, `time`, `command`, `mise exec --`, or as the command string of `bash -c` or `sh -c`. The install's step
has no `continue-on-error:` key and no `shell:` other than `bash`. Each job or composite action that provisions Node.js,
through a `setup-node` step, a mise action whose `install_args` name `node` or name nothing, or a `mise install`, `use`,
`upgrade`, `bootstrap`, `bs`, or `install-into` that names `node` or nothing, runs the retirement script directly after
that step and the frozen install directly after the retirement. The retirement step carries no `if:`,
`continue-on-error:`, or `working-directory:` key, and no `shell:` other than `bash`. The frozen install may carry an
`if:`, because skipping it runs nothing unfrozen; in a provisioning job it carries no `working-directory:` key. Only a
`mise exec` or `mise x` that runs after a retirement in the same job needs none of its own; a retirement in a composite
action does not count for the job that calls it.

Violated when: a CI install omits `--frozen-lockfile`, runs `npm`, `yarn`, or a bare `pnpm install`; an install shares
its step with another command, or an operator, redirection, heredoc, or substitution, such as `|| true`, `&&`, or
`if … fi`, can skip it or swallow its failure; a job that provisions the image does not run the retirement step directly
after provisioning and the frozen install directly after it; the retirement step or the frozen install carries a key or
shell that this rule forbids, or the retirement step runs a command other than the retirement script; a shell string or
`defaults` moves a provisioning job's steps to another shell or directory; or bundled `npm` or `npx` remains in the
selected managed Node image.

Checker limits: `js-toolchain` reads `run:` text as POSIX shell, whatever `shell:` names, and reads Dockerfile `RUN`
lines only for Node.js sources; review owns Dockerfile installs. A step it cannot parse, such as a PowerShell backtick,
is refused. A shell that reads standard input is refused when no heredoc body follows it, such as `curl … | bash`; its
heredoc body is read as commands, as in `bash -s -- prod <<EOF`. Inside `((…))` a `<<` is a shift, never a heredoc.
`bash -n`, `--version`, and `--help` run nothing and pass. Not read: a script file a step runs, a command named by a
variable, a substitution's output, the environment (`PATH`, `BASH_ENV`), mise tasks, and actions other than `setup-node`
and `mise-action`. Launchers read: `hippo run`, `corepack`, `env`, `timeout`, `mise`, `sudo`, `time`, `command`, `nice`,
`nohup`, `setsid`, `ionice`, `xargs`, `exec`, `stdbuf`, `doas`, `flock`, `npx`, `pnpx`, `bunx`, `eval`, `watch`, and
`pnpm` with `exec`, `x`, or `dlx`; a shell with `-c` runs its string. A shell string the checker must read is literal: a
variable in its command position, such as `bash -c "$CMD"`, is refused. The checker guards against drift by honest
authors, not deliberate evasion; review owns each unread form.

**5.** The pull-request gate runs `pnpm audit --audit-level=low`, and its exit code decides the gate.

Reason: a known vulnerability in a dependency must stop a merge.

Followed when: the gate runs the command and fails when it exits non-zero.

Violated when: no gate runs it, or the step ignores its exit code.

**6.** mise is the only source of the Node.js version. Rule 14 is the only exception.

Reason: a second version file lets a shell or CI job silently pick another version.

Followed when: `.mise.toml` sets the version, and CI installs Node.js through mise.

Violated when: `.nvmrc`, `.node-version`, a `volta` field, or any other step sets a Node.js version, outside rule 14.
