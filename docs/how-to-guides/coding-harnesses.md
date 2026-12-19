# Use a Supported Coding Harness

Choose Codex, Claude Code, OpenCode, Command Code, Muse, or Pi for repository work. The committed harness contract
declares each of them against the same repository-owned rules, skills, and Nx task routes. Muse enforces the same
repository policy through its `PreToolUse` hook; it ships no portable settings, so the install steps below do not cover
it. Command Code's generated native leaf adapters have static parity verified; native runtime discovery and enforcement
remain unverified. The Claude Code, Codex, OpenCode, Command Code, Muse, and Pi bindings generate agent adapters, and
Pi's discovery of them is unproven. Claude Code and OpenCode also get their safety boundaries and a verified `nx-mcp`
capability, while Codex and Pi, which have no per-agent permissions, get each agent's limits only through its
definition. Vendor models, built-in tools, credentials, local memory, plugins, and approval interfaces can still differ.

Command Code reads root `AGENTS.md` and `.agents/skills/` natively, without a shim or skill copies. Committed
configuration pins no model or effort: the model follows the active session, and Command Code 1.77.0's native
caller/resolver passes supported session reasoning effort to inherited-model leaves; absent or unsupported effort
supplies no override. Pure-function checks verify this behavior; provider calls remain unverified. A person's local
override may bind a model or effort in their own adapters. Roles declaring `subagent` or nonempty `dispatches` run from
their complete canonical definition in the main session, following the role's dispatch allowlist. Native leaves cannot
dispatch nested agents.

## Generate Your Agent Adapters

Agent adapters are generated on each machine and ignored by Git; instruction and skill adapters stay committed.
`pnpm install`, a merge, a branch checkout, and a harness session start generate them for you. Each of these only warns
when it cannot, and a plain clone runs none of them. To generate by hand:

```sh
rtk ./hippo run --class ephemeral --resource-tier standard --disk-path . -- ./rhino harness adapters generate
```

The first pull past the change that untracked them deletes the old adapters from your checkout, so generate again. A
new linked worktree gets them from the `post-checkout` hook when the checkout that adds it has hooks installed, and
otherwise at its first `pnpm install`. After `git pull --rebase` with local commits, generate by hand: the hook runs
before those commits are replayed.

Codex, Claude Code, Command Code, and Muse register the generator in their session-start hook settings; Pi and OpenCode
use a plugin. A harness may ask you to trust the project hooks first. No live session has proven that any of these fire.

For Pi, start it at the repository root and trust the project: it loads `.pi/` extensions only from the directory it
starts in. Without the policy extension, Pi applies no repository guard.

To pick your own models, copy `repo-config.local.example.yml` to `repo-config.local.yml`, edit it, and generate. To tell
agents about other places and machines, copy `agent-context.local.example.yml` to `agent-context.local.yml` and check it
with `./rhino context list`. Both files are ignored; never commit them. Keep them writable by you only
(`chmod go-w`). See
[Machine-Local Adapters](../../repo-governance/conventions/coding-harness-contract/002-machine-local-adapters.md) and
[Local Agent Context](../../repo-governance/conventions/local-agent-context.md).

## Prepare the Workspace

Installation, authentication, RTK setup, MCP startup, harness discovery, and the validation command below were not
exercised in the earlier documentation pass. Adapter generation and static parity are recorded as passing under RHINO
v0.12.0, before machine-local adapters. The pinned release is v0.20.0, so check static parity with `./rhino harness
adapters validate`; native runtime discovery and enforcement remain unverified.

1. Install repository prerequisites and run `pnpm install` from the repository root.
2. Install and authenticate only the harness you intend to use. Keep credentials and user-global configuration outside
   the repository.
3. Trust the cloned project when the harness asks. Review committed project configuration before accepting MCP startup.
4. Install RTK and configure its user-level integration:
   - Codex and Command Code read the committed RTK rule through `AGENTS.md`.
   - Claude Code uses `rtk init --global`.
   - OpenCode uses `rtk init --global --opencode`.
5. Run `rtk init --show` and confirm the expected integration without copying machine-local output into repository
   files.

## Confirm Discovery

From the repository root, use the harness's native discovery or context view to confirm:

- root repository rules resolve through `AGENTS.md`; Claude's `CLAUDE.md` imports that file without an overlay;
- every canonical skill under `.agents/skills/` is available, with Claude exposing an equivalent skill route under
  `.claude/skills/` for each;
- in Claude Code and OpenCode, every canonical agent under `agents/`, such as `web-researcher` and `swe-developer`, is
  available as a project subagent;
- `nx-mcp` resolves to the local executable vector `pnpm exec nx mcp` in the existing root `.mcp.json`; and
- `web-researcher` can read repository context and use web search/fetch, but cannot edit files or run shell commands,
  and its definition forbids spawning another agent.

Do not ask an agent to reveal its system prompt, credentials, local paths, or private session data. A discovery smoke
should report only pass or fail.

## Validate the Committed Contract

Command Code's generated leaf surface is `.commandcode/agents/*.md`; verify it after generation. Current shell policy is
indexed in [the native hook README](../../.commandcode/hooks/README.md). Personal `.commandcode/settings.local.json` and
the entire `.commandcode/taste/` tree remain ignored and preserved, with learning active. Native hooks provide no
permission-request event, so permission prompts have no notification integration. See
[Command Code agents](https://commandcode.ai/docs/agents), [settings](https://commandcode.ai/docs/settings), and
[hooks](https://commandcode.ai/docs/hooks).

Run the harness adapter check:

```sh
rtk ./hippo run --class ephemeral --resource-tier standard --disk-path . -- ./rhino harness adapters validate
```

The `harness adapters validate` check reads committed project files only. It does not start a harness, access the
network, mutate adapters, or validate user-global RTK installation.

If discovery fails, keep the contract strict. Check project trust, the harness version, local authentication, MCP
approval, and RTK status. Treat an unavailable required capability as a blocker; do not add copied instructions,
credentials, personal settings, or weaker adapter permissions as a workaround.
