---
description: >-
  Fixes what happens when a pinned upstream tool misbehaves: watch for defects in every use, check for an existing
  report, file an issue at the owner and continue, and fix through a bug-fix plan only a defect that blocks the work with
  no workaround.
when_to_use: >-
  Use when HIPPO, RHINO, or FERRET behaves unexpectedly here, or when recording which consumed tools this standard
  covers.
---

# Upstream Tool Defects

A maturing pinned tool fails in ways its own tests have not met, and a consumer is often the first to see it. A defect
silently worked around costs the next consumer the same again. This standard turns each sighting into a record at the
owner, and a blocking one into a fix there.

## Scope

It covers tools the repository consumes as pinned releases from an upstream it can contribute to. The
[Adopter Decision](#adopter-decision) records which tools those are and which repository owns each. A tool the
repository cannot change is reported through its project's own channel per [Bug Reports](../conventions/bug-reports.md);
the plan steps below do not apply.

## Watch While Using

Every use is also a check. A defect is behaviour that contradicts the tool's documentation, its own output, or its
stated contract: a wrong exit status, a misleading message, a crash, a silent no-op, a documented option that does
nothing. A peculiarity — behaviour that is not wrong but surprises a careful user — counts too, because the next user is
surprised the same way; its fix may be documentation.

## On a Sighting

1. **Reproduce** on the pinned version, then on the owner's latest trunk. A defect already fixed there needs a repin,
   not a plan.
2. **Check for duplicates** in the owning repository — open issues, open pull requests, and the owner's Project Plans
   — per [Bug Reports](../conventions/bug-reports.md).
3. **When a match exists, wait for it.** Link it from the current work, add to it what it lacks, and continue on a
   workaround. Repin once it lands, releasing it first per step 5 if no release carries it. Where the defect blocks the
   work in hand with no workaround, a match already in repair leaves that work blocked on the link. A match that is only
   an open issue or a `Ready` PP is not yet in repair: write the bug-fix plan of step 5, linking the match, and leave a
   `Ready` PP's id, status, and pages unchanged.
4. **When the defect has a workaround or does not block the work in hand, file it and continue.** Open an issue in the
   owner's tracker, or, where it has none, name it in the report to the user, with the report, the duplicate check, and
   the references, per [Bug Reports](../conventions/bug-reports.md). Write no Project Plan. Then resume the current work
   on the workaround.
5. **Only when the defect blocks the work in hand and no workaround exists, fix it.** Write a [bug-fix
   plan](../conventions/project-plan/008-bug-fix-plan.md) as a PP in the owner project's Project Plan section,
   researching the cause and the solution and citing every source. Create it before any fix lands, run the plan quality
   gate on it, and once its verdict is recorded and every open blocking row has an owner, execute it through the owner's
   delivery, regression test first. Once that test and the owner's full release gate pass on the exact revision, release
   the fix through the owner's release process without a further prompt, skipping no step, and repin every consumer.

A workaround is any route to the current work's outcome that does not edit the tool or its pin: another option or
command, a documented manual step, or a retry that reliably succeeds. It is recorded beside the link, issue, or PP so
the next consumer reuses it.

A security defect skips every public step and goes through the owner's private security channel.

## Why the Fix Lives at the Owner

The cause lives in the owner, so the fix does too, and the consumer never carries a local patch or a vendored copy. The
work that found the defect continues on a workaround rather than absorbing the fix, so it stays reviewable.

## Adopter Decision

| Tool   | Pin           | Owning repository                                                         |
| ------ | ------------- | ------------------------------------------------------------------------- |
| HIPPO  | `hippo.lock`  | [hippo](https://github.com/wahidyankf/hippo)                              |
| RHINO  | `rhino.lock`  | [rhino](https://github.com/wahidyankf/rhino)                              |
| FERRET | `ferret.lock` | [ose-public](https://github.com/wahidyankf/ose-public), `apps/ferret-cli` |

Each owner's route is a pull request to its `origin/main`; a defect's bug-fix plan follows that owner's own plan rules.
Adopting this standard is the standing request under which a defect's issue, a blocking defect's bug-fix plan, and a
merged fix's release once its tests pass need no further authorization.
