---
description: Indexes the repository-owned OpenCode plugins
when_to_use: Use when locating OpenCode native hooks for this checkout
---

# OpenCode Plugins

[`agent-policy.ts`](agent-policy.ts) handles native tool preflight for this physical checkout. It uses the
[shared client](../../scripts/agent-policy-client.ts) and [repository endpoint](../../scripts/agent-policy-hook.sh).
Protected-path data lives in [repository agent policy](../../.agents/agent-policy.json).

Serena registration is deferred in OpenCode. The global adapter routes ordinary operations to other repositories.

[`generate-adapters.ts`](generate-adapters.ts) runs the
[adapter generator](../../scripts/generate-local-adapters.sh) when OpenCode loads this project and when it creates a
session. No live OpenCode session has proven it.
