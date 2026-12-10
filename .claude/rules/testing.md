---
paths:
  - "src/**/*.ts"
  - "test/**/*.ts"
---

# Tests

- Seams under test: `updateTypeOf`; the `policy.ts` functions; `stateOf` in `state.ts`; and
  `run` through the fake in `test/helpers.ts`. A new seam is agreed before its first test.
- The GitHub API is the only boundary and the only thing faked. The fake holds the pull request
  in memory, so a test asserts what is on it afterwards (approvals, auto-merge, merge), not which
  calls were made or in what order.
- Every gate in `run.ts` has a test that it skips with its exact reason and writes nothing. A
  gate that takes back an auto-merge (`retract`) also has tests of what it undoes and what it
  leaves.
