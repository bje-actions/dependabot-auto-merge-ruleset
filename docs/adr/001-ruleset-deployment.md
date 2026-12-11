# ADR 001: Approve and auto-merge Dependabot pull requests from a ruleset

Date: 2026-12-09. Status: Accepted.

## Context

Four repositories each had a copy of `dependabot-auto-merge.yml` that used the `bje-merge`
App. These were bje-co/bje.co, bork-ltd/catalog, bork-ltd/farm and
bork-ltd/shippo-packing-slips. The goal is one check that an org or enterprise ruleset requires.
This check approves and auto-merges Dependabot pull requests everywhere. It also operates for
orgs in other enterprises and for orgs outside an enterprise.

## Decision

- A TypeScript action in this public repository, plus the workflow that a ruleset requires. We
  deploy them the same way as `bje-actions/conflict-label` (its ADR 0001) and
  `bje-actions/mermaid-preview`. We use TypeScript and not a shell workflow because sixteen
  skip paths need tests. Also, the enterprise Code Coverage ruleset requires 95%, and vitest
  measures it.
- **It never fails.** A ruleset workflow runs on every pull request. An org outside an
  enterprise has no `evaluate` mode. Because of this, the ruleset must require the check, and
  the check must not block.
  - The action never calls `setFailed`. Errors become a warning and `outcome=failed-open`.
  - The step has `continue-on-error: true` for a crash of the bundle itself. The action
    resolves at 4 minutes, inside the 5 minute job timeout.
  - The rulesets are `active` to prove the contract.
- **It acts only when a repository has its own gates.** Without them, an approval and
  auto-merge can merge an untested update. The gates are:
  - A repository ruleset that requires status checks on the base branch. Inherited rulesets do
    not count.
  - A CODEOWNERS file.
  - Auto-merge or a merge queue.
- **The App is an input, not a fixed secret name.** `app-client-id` and `app-private-key` are
  required inputs. Because of this, each caller names them. But an empty value (an org without
  the secret) causes a skip. In bje, the workflow reads `BJE_MERGE_APP_CLIENT_ID` and
  `BJE_MERGE_APP_PK`. Other enterprises call the action with their own names.
- **The workflow runs on `pull_request`, not `pull_request_target`.** Since 2026-12-02, GitHub
  blocks `pull_request_target` in public repositories by default. The run then ends in
  `startup_failure`, and an `active` ruleset can block the pull request on it. On
  `pull_request`, a Dependabot run reads Dependabot secrets, not Actions secrets. Because of
  this, each org puts the App secrets in the Dependabot store too. The token for the workflow
  is read-only, and the action needs only reads from it.
- **Octokit, not the gh CLI.** `gh pr merge --auto` is the GraphQL `enablePullRequestAutoMerge`
  mutation (cli/cli `pkg/cmd/pr/merge/http.go`). It gives no merge method with a merge queue,
  and uses a direct `mergePullRequest` when the pull request is already mergeable. Because the
  action does the same, auto-merge and merge queues operate as with gh. Dependabot bases its
  pull requests on the default branch or its `target-branch`, never on another pull request.
  Because of this, stacks need nothing, and each rule check reads the base ref of the pull
  request.
- **The update type comes from the commit message.** It is the metadata block that
  `dependabot/fetch-metadata` parses. The action reads it through the commits API. A custom
  property, `dependabot-auto-merge-semver`, sets the highest type that merges. No value means
  `major`.
- **It takes back only what it set up.** Dependabot can rebuild a pull request in place. Then an
  update that the App set to auto-merge can go above the threshold. It can also lose its semver
  update type. Or the repository can set the property to `disabled` after the auto-merge.
  - In these cases, the action turns off the auto-merge (`disablePullRequestAutoMerge`). It
    also dequeues the pull request (`dequeuePullRequest`). It does this only when the actor that
    set it up (`autoMergeRequest.enabledBy`, `mergeQueueEntry.enqueuer`) is a `Bot`. The login of
    that `Bot` must be the slug of the App. bork-ltd/catalog and bork-ltd/farm show `enabledBy`
    as `Bot` `bje-merge` on the auto-merges from the old workflow.
  - The action does not change a `gh pr merge --auto` from a person, because the person chose
    it. The action also dequeues, because GitHub's merge queue docs do not say that a push
    removes a queued pull request.
  - Neither mutation takes an expected head. Because of this, the action does not act when the
    head moved, and the run for the new commit decides. A push in the gap after its read can
    still lose its auto-merge. If this occurs, the error is on the side of no merge.
  - The action does not remove the App's approval. With no auto-merge, that approval merges
    nothing by itself.
- **The author gate is the pull request author**, not `github.actor`. The per-repository
  workflows that it replaces have the same gate. A person can push a lockfile fix to a
  Dependabot branch. That push must not remove the pull request from auto-merge.

## Verified before the decision

- Dependabot `pull_request_target` runs get org Actions secrets (bork-ltd/catalog run
  48029048852 minted the bje-merge token as `dependabot[bot]`).
- The default `pull_request_target` policy stops the Conflict label and Labeler ruleset
  workflows with `startup_failure` in this public repository. In private bork-ltd/catalog, they
  still ran on 2026-12-08.
- `GET /repos/{r}/codeowners/errors` returns 404 without a CODEOWNERS file and
  `{"errors":[]}` with one.
- `GET /repos/{r}/rules/branches/{branch}` gives the `ruleset_source_type` of each active rule.

## Open, to verify in the sandbox rollout

- Does a workflow that a ruleset requires get the Dependabot secrets of the target org? Until we
  verify this, the action passes with "no App credentials". This is the fallback in the design.
- The take-back mutations, `disablePullRequestAutoMerge` and `dequeuePullRequest`, have not
  run against GitHub. Verify these items:
  - `mergeQueueEntry.enqueuer` is the App when its auto-merge put the pull request in the
    queue.
  - The disable is successful on a queued pull request. If it throws, the run fails open before
    the dequeue.
  - The permissions of the App include the dequeue.
- Which App permission reads a repository ruleset (`GET /repos/{r}/rulesets/{id}`)? The docs page
  does not name it. Without it, the read fails when a code owner rule has a ruleset ID. Then the
  code owner check (check 8) fails open, and the action does not approve.

## Consequences

- After a change to the action merges to `main` here, the next `v1` move applies it. It then
  reaches every pull request in every target repository. A change to
  `.github/workflows/dependabot-auto-merge-ruleset.yml` reaches them immediately when it merges.
  The rulesets require that file at `refs/heads/main`. CI runs typecheck, lint, tests at 100%
  coverage, a dist-matches-source check, and a smoke run of the pull request's own build.
- The ruleset workflow pins `@v1`. `continue-on-error` does not apply when GitHub cannot resolve
  the action. That job fails in setup, and with an `active` ruleset, the job then blocks. Create
  a ruleset only after `v1` exists (the first release is `v1.0.0`). Never delete the tag.
- We remove the per-repository workflows after the ruleset is active. Repositories that set no
  custom property merge every semver level.
