# Plan UI Design

Apply this convention when an explicitly requested formal plan creates or materially changes user interface behaviour.
The goal is to make complex UI work reviewable before implementation without turning every working plan into a
repository artifact.

## Required Exploration

Attach project-bound design assets to the PP, and link them from the main page and the TRD. Assets alone do not justify
supporting pages; choose the technical shape through the reader, cohesion, and navigation criteria.

Embed all nine lo-fi assets and all three selected hi-fi assets in the UI Design section of the TRD, or a mapped
`NNN - UI design` supporting page when UI design has a distinct reader job. Label each alternative and image group
as selected or not selected, and show the decision rationale beside the comparison. The main page displays at least
one selected hi-fi preview and links the full comparison.

Use two fidelity stages for the same representative task and content:

1. Create three distinct lo-fi alternatives on desktop, tablet, and mobile: nine assets total.
2. Compare usability, accessibility, implementation cost, and product fit; name one selected alternative and explain
   why.
3. Create hi-fi assets only for the selected alternative on desktop, tablet, and mobile: three assets total.

When studying another product, record which artifact or interaction disciplines are adopted and which visual/product
choices are rejected. Use references as evidence, not as permission to copy an unrelated identity.

Use accessible SVG by default for deterministic, diffable wireframes and mockups. Use raster only when photographic or
bitmap fidelity is material. Every SVG needs a unique `<title>` and `<desc>`; every Markdown embed needs useful alt
text. Do not rely on color alone.

Name assets `ui-<option>-<fidelity>-<device>.svg`, where fidelity is `lofi` or `hifi` and device is `desktop`, `tablet`,
or `mobile`.

## Plan Documentation

The UI Design section of the TRD, or its mapped `NNN - UI design` page, must state:

- the UI's user, job, states, and real product copy;
- the three alternatives and their device behaviour;
- the selected alternative, trade-offs, palette/type/layout tokens, and reusable components;
- keyboard, focus, error, empty, loading, reduced-motion, and responsive expectations; and
- exact implementation, test, specification, and asset paths through the File Impact section or its split companion.

Each UI-affecting PRD acceptance criterion names its affected routes, rendered states, and supported viewport classes.
The Delivery page traces exploration, selection, implementation, accessibility checks, and a post-implementation manual
browser check of that matrix at the exact served origin. Automation, code inspection, inferred layout behaviour, and
static assets supplement but never replace this proof. Record route, state, viewport class, and pass/fail without
private values. Never include real accounts, credentials, cookies, private identifiers, or user data in an asset or
evidence.

The Delivery page also includes the [exploratory and usability
passes](../workflows/quality/exploratory-usability-review.md) as required checkpoints with their Learnings proof; every
UI-affecting plan carries them regardless of size.
