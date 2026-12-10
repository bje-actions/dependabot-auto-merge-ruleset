---
paths:
  - ".github/workflows/**"
---

# CI

The job names `Build and test` and `Smoke test on this pull request` are required checks on the
repo ruleset Require CI. The header comment in `ci.yml` says what renaming or adding one entails.

`dependabot-auto-merge-ruleset.yml` is not CI for this repository: it is the workflow an org or
enterprise ruleset requires on every pull request elsewhere (`rulesets/README.md`). Keep its
`continue-on-error: true`, its `timeout-minutes` above the 4 minute deadline in `src/main.ts`,
and its lack of a checkout.
