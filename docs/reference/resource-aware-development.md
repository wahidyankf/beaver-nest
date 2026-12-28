# Resource-Aware Development

[HIPPO](https://github.com/wahidyankf/hippo) guards local compute without guaranteeing that a host survives. Its source,
specifications, protocol, and releases stay upstream. Beaver Nest owns its pin, bootstrap, local policy, mappings, and
invocations.

## Execution Contract

Give local compute exactly one guard with a disk path:

```sh
./hippo run --class ephemeral --resource-tier standard --disk-path . -- pnpm exec nx run -p <project> -t <target>
```

Targets that own a service or port lease own the guard; callers never wrap them again. Recovery and status run directly.

Use `ephemeral` for repeatable work, `service` for development servers, and `transactional` for indivisible mutations.
Every class takes fixed capacity; never change class to gain priority. Choose the smallest tier (`light`, `standard`,
`heavy`) that fits, and move up only on measured need.

Schema 3 keeps one FIFO waiter, grants the largest safe vector, and launches at most once. Independent graph nodes may
overlap through HIPPO. Keep dependencies, shared outputs, ordered stages, migrations, build state, ports, transactions,
locks, and proven serialization.

## Reservations and Recovery

Children receive immutable `HIPPO_CONCURRENCY` and `HIPPO_RESERVED_MEMORY_BYTES`. The wrapper maps CPU only to
`NX_PARALLEL`, `GOMAXPROCS`, and `DOTNET_PROCESSOR_COUNT`: missing values receive it, smaller values survive, larger
values are clamped, and malformed values fail.

The exit status says what to do, and the `hippo: [hippo.area.reason]` line on stderr says which case. Read both.

- Exit `124` means a limit stopped the work; it is not a test failure. `hippo.limit.storage-blocked` means free space
  safely first, since waiting frees no disk. `hippo.limit.capacity-deferred` may be retried only when a new schema-1
  receipt proves `never-started`; a pressure shed or a `started-safety-stop` needs recovery that fits the payload.
- Exit `125` means HIPPO started nothing. `hippo.coordination.protocol-mismatch` is a peer protocol mismatch:
  never retry it; inspect `./hippo status`, then drain or upgrade the incompatible client.
  `hippo.policy.replan-required` and the `hippo.config.*` reasons mean invalid configuration, an impossible
  reservation, an invalid mapping, or a strict profile mismatch. Replan instead of looping.
- Exit `2` means the invocation is unusable. Read the message and fix the command.
- Exit `126` and `127` mean the guarded command cannot be run, or is not there.
- Exit `1` means the work ran and the answer is empty. It is a result, never a capacity signal.

Child exit codes pass through, even ones that collide with a HIPPO status. Only HIPPO's own failures write the `hippo:`
line.

`hippo.lock` pins identity, not behaviour. Before you change behaviour, read the Hippo repository at the commit in
`hippo.lock`, then align documents, Gherkin, and checks with what it documents. Never infer a capability from the
version number.

Critical pressure sheds eligible ephemeral work first, then services; transactions are last. Only the owning guard
signals, reaps, and releases its child.

## Enforcement

A sibling Nx fan-out without a guard once forced a host restart: HIPPO cannot shed work it does not know about. The
Muse and Pi bindings refuse unguarded compute before it starts. Other agents rely on the guard of their machine. Both
check that a guard is present, not whether the class is right.

## Nx Cache

Nx keeps its cache under `.nx/`. Remove it only with `pnpm exec nx reset` under one guard, never while another task
runs.
