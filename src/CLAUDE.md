# src

- `main.ts`: entry point. Reads inputs and the event, wires the adapters, races `run` against the
  4 minute deadline, sets outputs, exits 0. Excluded from coverage with `github.ts`. The smoke job in
  `ci.yml` runs `main.ts`: a pull request from a person skips at the author gate before any API
  call, and a Dependabot one reads the custom property, then skips on the empty credentials. The
  sandbox rollout exercises the rest of `github.ts`.
- `github.ts`: the Octokit adapter. `Reader` uses the workflow token; `Writer` is the App, minted
  by `connector` with `@octokit/auth-app` (the client ID goes in `appId`) and scoped to the one
  repository.
- `run.ts`: the gates in order (README table), then approve and merge. Every skip is a notice
  and `outcome=skipped`; every error is `failed-open`.
- `policy.ts`: pure rules: the custom property, repository-only status checks, merge queue,
  merge method order, and `mergePlanOf`, which mirrors `gh pr merge --auto`.
- `metadata.ts`: the semver update type from Dependabot's commit message block.
- `../dist/index.js`: the ncc bundle consumers run. Committed; lefthook rebuilds it on commits
  touching `src/*.ts`, `package.json` or `pnpm-lock.yaml`, and CI fails when it does not match.
