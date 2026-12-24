# Technical Shape and Ordered Companions

The technical part of a PP is its TRD page, in one of two shapes:

- **single page**: the TRD page alone. Choose it when the technical design fits in one document a reader will actually
  finish.
- **with supporting pages**: the TRD page plus ordered supporting child pages. Choose it when it does not.

Growing from the single page to supporting pages is normal. The TRD page lists each supporting page in the same change
that creates the first one, so the list never lags behind the tree.

## Supporting Page Naming

Each supporting page is a child of the page it supports, usually the TRD, titled `NNN - Title`:

- `NNN` is exactly three digits, zero-padded: `001`, `002`, ... `010`.
- Numbering starts at `001` and is contiguous. No gaps, no duplicates, no `000`.
- The title is short and describes the content: `007 - Release packaging`, not `007 - Part 7` and not `007 - Misc`.
- The numeric order **is** the reading order.

Three digits rather than two because a set that outgrows `99` would otherwise have to be renumbered wholesale, and one
that outgrows `9` under two digits sorts `10` before `2` in every tool that sorts lexically.

The wiki tree shows the supporting pages in ascending `NNN` order. A page out of that order is put right with
`outline documents move`, per the [operating-outline skill](../../../.agents/skills/operating-outline/SKILL.md). Before
reporting a change to supporting pages, the writer reads them back and confirms that order.

## The TRD Declares the Order

The TRD page lists every supporting page as a link, in numeric order. That list is the contract: a supporting page
missing from the list, or listed but missing from the tree, is a failure. The ordinal tells a reader the sequence but
not the reason for it; the TRD page is where the sequence is explained.

## Renumbering Is Atomic

Inserting a supporting page between `003` and `004` renumbers everything from `004` upward, updates the TRD list, and
updates every inbound link, in one change. There is no `003a`, no `003.5`, and no reuse of a number freed by a deletion.

This costs more than appending, and that cost is the point: it keeps the ordinals meaningful instead of turning them
into arbitrary identifiers that happen to be numeric.

## The Same Rule Elsewhere

An ordered companion set that a repository stores as files, not only a plan's supporting pages, is named
`NNN-descriptive-kebab-case.md`, with the same numbering and reading order. A reader who learns the rule once should not
have to learn a second variant.
