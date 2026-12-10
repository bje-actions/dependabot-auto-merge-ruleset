# src

- `main.ts`: the entry point. It reads the inputs and the event and connects the adapters. Then
  it races `run` against the 4 minute deadline and sets the outputs. It writes the job summary
  only when `summaryLineOf` gives a line. Then it exits 0. The coverage excludes it and
  `github.ts`.
  - The smoke job in `ci.yml` runs `main.ts`. For a pull request from a person, the action skips
    at the author gate before an API call. For a Dependabot pull request, the action reads the
    custom property, then skips on the empty credentials. The sandbox rollout tests the rest of
    `github.ts`.
- `github.ts`: the Octokit adapter. `Reader` uses the workflow token, and `Writer` is the App.
  `connector` mints `Writer` with `@octokit/auth-app` (the client ID goes in `appId`) and limits
  it to the one repository. `Writer.ruleset` reads a ruleset with the App token, so
  `current_user_can_bypass` applies to the App. Do not put parsers in it. Put them in `state.ts`
  or `policy.ts`, where tests can reach them. Send each GraphQL call through `graphql`, not
  `octokit.graphql`. It refuses reserved variable names at compile time. Nothing else enforces
  its use.
  `test/graphql-variables.typecheck.ts` checks the type.
- `state.ts`: the query for the state of the pull request, and its parser, `stateOf`. The parser
  gets the approvals of the current head only. It also finds which App (a `Bot` login) set up an
  auto-merge or a queue entry.
- `run.ts`: the gates in sequence (README table), then approve and merge. Each skip is a notice
  and `outcome=skipped`. Each error is `failed-open`. `retract` turns off an auto-merge or queue
  entry that this App set up. It runs before the `disabled`, no-update-type and threshold skips.
  The code owner skip does not call it. That skip sets `Result.detail`, which goes in the job
  summary only. The `reason` output stays one short sentence.
- `policy.ts`: pure rules. These are the custom property, the API maps (`branchRuleOf` and
  `rulesetAccessOf`), repository-only status checks, code owner rulesets, merge queue, merge
  method sequence, `mergePlanOf` and `retractionsOf`. `mergePlanOf` does the same as
  `gh pr merge --auto`.
- `summary.ts`: `summaryLineOf` makes the job summary from a `Result`. It gives `null` for the
  four success outcomes. A skip or a failed-open run gets a line with the warning mark, then the
  `detail`, if there is one. `codeOwnerDetailOf` writes the detail for the code owner skip.
- `metadata.ts`: the semver update type from Dependabot's commit message block.
- `../dist/index.js`: the ncc bundle that consumers run. Git tracks it. lefthook rebuilds it on
  commits that change `src/*.ts`, `package.json` or `pnpm-lock.yaml`. CI fails when it does not
  match.
