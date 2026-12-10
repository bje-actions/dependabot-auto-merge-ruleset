---
paths:
  - ".github/workflows/**"
---

# CI

The job names `Build and test` and `Smoke test on this pull request` are required checks on the
repo ruleset Require CI. The header comment in `ci.yml` tells what you must do when you rename
or add a job.

`dependabot-auto-merge-ruleset.yml` is not CI for this repository. It is the workflow that an
org or enterprise ruleset requires on every pull request in other repositories
(`rulesets/README.md`). Keep its `continue-on-error: true`. Keep its `timeout-minutes` above the
4 minute deadline in `src/main.ts`. Do not add a checkout to it.
