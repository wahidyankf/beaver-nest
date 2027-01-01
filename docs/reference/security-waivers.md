# Security and dependency-age waivers

The owner's dependency rule (2026-12-12) requires every dependency that the repository adds or upgrades to be at least
14 days old, published on or before 2026-11-28, and free of known advisories. Where no release meets both, the release
that closes a known advisory is taken and listed here. The owner-approved TP-adoption change (#281, 2026-12-18)
recorded the minimum-age and date-cutoff exception for the capabilities listed below. Future
exceptions require the owner's authorization. Ages are counted on 2026-12-12. The absinthe
and phoenix_live_view rows count on 2026-12-18. The mint row counts on 2026-12-29.

For the owner's pnpm and Oxc migration, including its BEAM security repairs (2026-12-21), the owner authorized a
rolling minimum age of seven days with no known CVEs. The earlier dependency rule applies to unrelated additions
and upgrades.

The migration pins OTP 29.2 (2026-12-09), Elixir 1.20.5 (2026-10-29), Hex 2.8.0 (2026-12-07), and Rebar3 3.28.1
(2026-12-07). The Rebar3 source build replaces its vendored `ssl_verify_fun` 1.1.6 with 1.1.8 (2026-10-30) to close
CVE-2026-117666. The remaining vendored package graph is unchanged and audited. The local source-built OTP uses
OpenSSL 3.5.10 (2026-12-01), since the vendor's macOS binary bundles vulnerable OpenSSL 3.5.8. The Ubuntu CI build
links the OS-supplied `libcrypto.so.3`. The workflow verifies package ownership and installed version. All these
pins meet the migration's seven-day requirement.

The OSV EEF-CVE-2026-133565 record reports OTP 29.2 despite its published fix. The
[upstream advisory](https://github.com/erlang/otp/security/advisories/GHSA-jg9p-6p65-g6mj) identifies 29.2 as patched,
and its referenced fix commit is an ancestor of that exact tag. The built runtime passes a packet bounds regression
check. No CVE waiver is introduced for these toolchain pins.

| Package                         | Locked  | Released   | Age (days) | Reason                                        |
| ------------------------------- | ------- | ---------- | ---------- | --------------------------------------------- |
| phoenix                         | 1.8.18  | 2026-12-10 | 2          | Closes 3 advisories of 1.8.11                 |
| phoenix_live_view               | 1.2.17  | 2026-12-14 | 4          | Closes 3 advisories of 1.2.16                 |
| absinthe                        | 1.14.2  | 2026-12-11 | 7          | Closes 9 advisories of 1.12.0                 |
| hpax                            | 1.1.1   | 2026-12-11 | 1          | Closes 3 advisories of 1.0.4                  |
| yaml_elixir                     | 2.13.0  | 2026-12-03 | 9          | Closes 1 advisory of 2.12.2                   |
| mdex                            | 0.15.1  | 2026-12-04 | 8          | Closes 10 advisories of 0.14.6                |
| mdex_native                     | 0.3.6   | 2026-12-04 | 8          | Required by mdex 0.15.1                       |
| mint                            | 1.12.2  | 2026-12-28 | 1          | Closes 5 advisories of 1.10.2 and 1 of 1.12.0 |
| minimatch                       | 11.0.25 | 2026-12-25 | 5          | Path C: GHSA-p9q2-3w37-w9wr, see below        |
| @isaacs/nonrecursive-glob-match | 1.1.13  | 2026-12-25 | 5          | Path C: required by minimatch 11.0.25         |

## Path C: minimatch 11.0.25 (2026-12-30)

- Published: minimatch 11.0.25 on 2026-12-25 at 21:29Z, and `@isaacs/nonrecursive-glob-match` 1.1.13 on 2026-12-25 at
  17:58Z. Ages in the table are counted on 2026-12-30.
- Closes: GHSA-p9q2-3w37-w9wr (CVE-2026-162207, Medium), a superlinear CPU denial of service in minimatch 11.0.0 to
  11.0.24.
- Path C: no clean release is seven days old, so the release-age rule needs an exception.
- Owner: approved minimatch 11.0.25 on 2026-12-30, until 2027-01-01T21:29Z.
- Companion: `@isaacs/nonrecursive-glob-match` 1.1.13 is excluded only as the required dependency of that patch. The
  owner did not approve it separately.
- Removal: after 2027-01-01T21:29Z, remove both `minimumReleaseAgeExclude` entries in `pnpm-workspace.yaml` and the two
  rows above.
- Known residual: GHSA-j45f-28x4-x885 (Low, published 2026-12-29, affects 11.0.0 to 11.0.30, fixed in 11.0.31) still
  applies to 11.0.25. `pnpm audit` does not report it at this time. This exception does not cover 11.0.31.
  11.0.25 is not clean of all advisories.

## Advisory IDs

- minimatch 11.0.0 to 11.0.30: GHSA-j45f-28x4-x885 (Low), still open on 11.0.25; fixed in 11.0.31.
- minimatch 11.0.0 to 11.0.24: GHSA-p9q2-3w37-w9wr (CVE-2026-162207), closed by 11.0.25.
- phoenix 1.8.11: EEF-CVE-2026-121807, EEF-CVE-2026-128361, EEF-CVE-2026-129344.
- phoenix_live_view 1.2.9: EEF-CVE-2026-126334, EEF-CVE-2026-144442. Closed by 1.2.16, which 1.2.17 replaces.
- phoenix_live_view 1.2.16: EEF-CVE-2026-134907, EEF-CVE-2026-144882, EEF-CVE-2026-147458.
- absinthe 1.12.0: EEF-CVE-2026-129750, EEF-CVE-2026-140444, EEF-CVE-2026-141134, EEF-CVE-2026-146746,
  EEF-CVE-2026-149194, EEF-CVE-2026-150367, EEF-CVE-2026-150520, EEF-CVE-2026-151143, EEF-CVE-2026-152216.
- hpax 1.0.4: EEF-CVE-2026-129527, EEF-CVE-2026-139970, EEF-CVE-2026-144493.
- yaml_elixir 2.12.2: EEF-CVE-2026-140436.
- mdex 0.14.6: the ten IDs that were the former mdex waiver list.
- mint 1.10.2: EEF-CVE-2026-134902, EEF-CVE-2026-140329, EEF-CVE-2026-143856, EEF-CVE-2026-144881, EEF-CVE-2026-144982.
- mint 1.12.0: EEF-CVE-2026-155482 (GHSA-342q-p7p7-qqcm), closed by 1.12.2.
- plug 1.20.4: EEF-CVE-2026-130409, EEF-CVE-2026-135639, EEF-CVE-2026-155471.

## Notes

- The mint 1.12.2 waiver is an owner decision for mint only, authorized on 2026-12-29 so that the lint gate's
  `mix hex.audit` passes. Its advisory is EEF-CVE-2026-155482, which 1.12.0 carries and 1.12.2 closes. 1.12.2 was
  released on 2026-12-28, below the seven-day floor until 2027-01-04. Remove this waiver (the row, its advisory line,
  and this note) once mint 1.12.2 is seven days old on 2027-01-04. The pin stays.
- mdex 0.15.1 needs mdex_native 0.3.6. Its changelog says that mdex_native 0.3.6 (Comrak 1.3) fixes two Comrak
  advisories, GHSA-4ph3-gfgp-5p93 and GHSA-3cq8-vvcj-gq29. OSV did not resolve those IDs, so that claim is unverified
  here.
- mdex 0.15.0 also closes the ten advisories, but it needs mdex_native 0.3.4 (Comrak 1.2). The pin takes 0.15.1.
- absinthe 1.13.0, 1.14.0, and 1.14.1 each still carry at least one of those advisories, so 1.14.2 is the lowest clean
  release. Neither absinthe_plug nor absinthe_phoenix needed a bump.
- minimatch 11.0.12 was kept for the ESLint lint tool on the owner's direction. That tool is gone with the move to
  oxlint, so the row is retired. The pnpm tree lifts minimatch 7.x to 10.x through an override to 11.0.10 (18 days),
  which `pnpm audit` reported clean. Superseded on 2026-12-30 by the 11.0.25 override (see Path C above).
- The pnpm migration (2026-12-19) bumps nx to 23.3.0 (72 days), happy-dom to 21.0.4 (59 days), and vitest and
  @vitest/coverage-v8 to 5.0.5 (64 days), and sets `@types/node` to 26.6.5 (71 days). Overrides in
  `pnpm-workspace.yaml` lift transitive packages to the lowest release that closes every advisory `pnpm audit`
  reported: dompurify 3.5.0 (26 days), fast-uri 3.1.9 (60), js-yaml 4.3.2 (114), katex 0.18.2 (132), minimatch 11.0.10
  (18, since superseded), semver 7.8.6 (46), source-map-js 1.2.2 (79), undici 7.30.1 (64), vite 8.3.7 (39), and ws
  8.23.0 (36). Ages are counted on 2026-12-19; each is at least 14 days old, so none needs a waiver.
- The `es-toolkit` override to 1.53.1, added on 2026-12-23, closes GHSA-mc5p-3gj7-h877, which affects 1.26.0 up to but
  not including 1.53.1. 1.53.1 was published on 2026-10-30, so it was 54 days old and needs no waiver.
- The 2027-01-01 patches use overrides that lift js-yaml 4.x below 4.3.3 to 4.3.3, and ws 8.x below 8.23.4 to 8.23.4.
  Ages are counted on 2027-01-01. js-yaml 4.3.3 (published 2026-12-06, 26 days) closes GHSA-2xrw-5p2q-h55j. ws 8.23.4
  (published 2026-12-18, 14 days) closes GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr, GHSA-8862-65x6-997w, and
  GHSA-25qv-j4h4-x525. Both meet the 14-day floor, so neither needs a waiver.
- The repository's HIPPO pin, the owner's own tool, moves to v0.15.0 (commit
  `d3fcdfce108da22f24616006752566020e0f5fea`, published 2027-01-01 11:51 UTC, digests from its `checksums.txt`). The
  owner authorized this exception on 2026-12-31: the minimum age does not hold back the repin of the owner's own HIPPO
  release. It covers HIPPO v0.15.0 only.
- cross-spawn 7.1.1 was published on 2026-11-28 at 23:09 UTC. The owner's date rule accepts it, but by clock time it is
  about 13.5 days old on 2026-12-12, which is the closest case. The owner can ask for 7.1.0 instead.
- Packages that need no waiver: swoosh 1.30.0 (24 days, the oldest release that accepts idna 8.x), idna 8.0.0 (30 days),
  websock 0.5.3 (2023). acorn 8.19.0, brace-expansion 5.1.0, eslint-scope 9.1.2, and flatted 3.4.4 were the ESLint
  lint tool's and left with it.

## Proof

`mix hex.audit --check-unused-ignores` and `mix deps.audit` run in `lint` for the app.
`pnpm audit --audit-level=low` on the root tree reports no known vulnerabilities.
