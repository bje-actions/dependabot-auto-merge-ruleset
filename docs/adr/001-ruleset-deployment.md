# ADR 001: Approve and auto-merge Dependabot pull requests from a ruleset

Date: 2026-12-09. Status: Accepted.

## Context

Four repositories each carried a copy of `dependabot-auto-merge.yml` using the `bje-merge`
App: bje-co/bje.co, bork-ltd/catalog, bork-ltd/farm and bork-ltd/shippo-packing-slips. The
goal is one check, required by an org or enterprise ruleset, that approves and auto-merges
Dependabot pull requests everywhere, and that also works for orgs in other enterprises and
outside any enterprise.

## Decision

- A TypeScript action in this public repository, plus the workflow a ruleset requires,
  deployed the same way as `bje-actions/conflict-label` (its ADR 0001) and
  `bje-actions/mermaid-preview`. TypeScript over a shell workflow because eighteen skip paths
  need tests, and the enterprise Code Coverage ruleset asks for 95% that vitest measures.
- **It never fails.** A ruleset workflow runs on every pull request, and an org outside an
  enterprise has no `evaluate` mode, so the check is required and must not block. The action
  never calls `setFailed`; errors become a warning and `outcome=failed-open`. The step has
  `continue-on-error: true` in case the bundle itself crashes, and the action resolves at 4
  minutes, inside the 5 minute job timeout. The rulesets are `active` to prove the contract.
- **It acts only when a repository has its own gates.** A repository ruleset requiring status
  checks on the base branch (inherited rulesets do not count), a CODEOWNERS file, and
  auto-merge or a merge queue.
  Without them, an approval and auto-merge would merge an untested update.
- **The App is an input, not a fixed secret name.** `app-client-id` and `app-private-key` are
  required inputs, so every caller names them, but an empty value (an org without the secret)
  is a skip. In bje the workflow reads `GH_APP_CLIENT_ID` and `GH_APP_PRIVATE_KEY`; other
  enterprises call the action with their own names.
- **Octokit, not the gh CLI.** `gh pr merge --auto` is the GraphQL `enablePullRequestAutoMerge`
  mutation (cli/cli `pkg/cmd/pr/merge/http.go`): no merge method with a merge queue, a direct
  `mergePullRequest` when the pull request is already mergeable. The action does the same, so
  auto-merge and merge queues behave as with gh. Dependabot bases its pull requests on the
  default branch or its `target-branch`, never on another pull request, so stacks need nothing;
  every rule check reads the pull request's base ref.
- **The update type comes from the commit message**, the metadata block that
  `dependabot/fetch-metadata` parses, read through the commits API. A custom property,
  `dependabot-auto-merge-semver`, sets the highest type that merges; unset means `major`.
- **It takes back only what it set up.** Dependabot can rebuild a pull request in place, so
  an update the App set to auto-merge can later exceed the threshold, lose its semver update
  type, or land on a repository that has since set the property to `disabled`. Then the action
  turns off the auto-merge (`disablePullRequestAutoMerge`) and dequeues the pull request
  (`dequeuePullRequest`), but only when the actor that set it up (`autoMergeRequest.enabledBy`,
  `mergeQueueEntry.enqueuer`) is a `Bot` whose login is the App's slug. bork-ltd/catalog and
  bork-ltd/farm show `enabledBy` as `Bot` `bje-merge` on the auto-merges the old workflow set.
  A person's `gh pr merge --auto` is a deliberate choice and stays. It dequeues as well because
  GitHub's merge queue docs do not say a push removes a queued pull request. Neither mutation
  takes an expected head, so the action does not act when the head moved: the run for the new
  commit decides. A push in the gap after its read can still lose its auto-merge, which errs
  toward not merging. The App's approval stays; with no auto-merge it merges nothing by
  itself.
- **The author gate is the pull request author**, not `github.actor`. The per-repository
  workflows it replaces gate the same way: a person pushing a lockfile fix to a Dependabot
  branch must not drop the pull request out of auto-merge.

## Verified before the decision

- Dependabot `pull_request_target` runs get org Actions secrets (bork-ltd/catalog run
  48029048852 minted the bje-merge token as `dependabot[bot]`).
- `GET /repos/{r}/codeowners/errors` answers 404 without a CODEOWNERS file and
  `{"errors":[]}` with one.
- `GET /repos/{r}/rules/branches/{branch}` reports each active rule's `ruleset_source_type`.

## Open, to verify in the sandbox rollout

- Whether a ruleset-required workflow gets the target org's Actions secrets. Until verified
  the action passes with "no App credentials", which is the designed fallback.
- The take-back mutations, `disablePullRequestAutoMerge` and `dequeuePullRequest`, have not
  run against GitHub. To verify: that `mergeQueueEntry.enqueuer` is the App when its
  auto-merge put the pull request in the queue, that the disable succeeds on a queued pull
  request (if it throws, the run fails open before the dequeue), and that the App's
  permissions cover the dequeue.

## Consequences

- A change to the action merged to `main` here reaches every pull request in every targeted
  repository on the next `v1` move. A change to `.github/workflows/dependabot-auto-merge-ruleset.yml`
  reaches them as soon as it merges: the rulesets require that file at `refs/heads/main`. CI
  runs typecheck, lint, tests at 100% coverage, a dist-matches-source check, and a smoke run
  of the pull request's own build.
- The ruleset workflow pins `@v1`. `continue-on-error` does not cover an action that cannot
  be resolved: that job fails in setup and, under an `active` ruleset, blocks. Create a ruleset
  only after `v1` exists (the first release is `v1.0.0`), and never delete the tag.
- The per-repository workflows are removed once the ruleset is active. Repositories that set no
  custom property merge every semver level.
