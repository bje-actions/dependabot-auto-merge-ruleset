---
paths:
  - "src/**/*.ts"
  - "test/**/*.ts"
---

# Tests

- Seams under test: `updateTypeOf`, the `policy.ts` functions, `stateOf` in `state.ts`,
  `summaryLineOf`, and `run` through the fake in `test/helpers.ts`. Agree on a new seam before
  its first test.
- The GitHub API is the only boundary, and it is the only thing that the tests fake. The fake
  keeps the pull request in memory. Because of this, a test asserts what is on the pull request
  at the end (approvals, auto-merge, merge). It does not assert which calls the code made, or
  their sequence.
- Each gate in `run.ts` has a test. The test shows that the gate skips with its exact reason and
  writes nothing. A gate that takes back an auto-merge (`retract`) also has tests for what it
  removes and what it does not change.
