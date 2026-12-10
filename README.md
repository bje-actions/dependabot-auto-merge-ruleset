# Dependabot auto-merge ruleset

A GitHub Action that approves Dependabot pull requests and enables auto-merge on them as a
GitHub App, built to be **required by an org or enterprise ruleset** on every pull request.

It is not a quality gate, so it never fails. When a check below does not hold, it passes with
a notice that says why, and its `outcome` output is `skipped`. When auto-merge or the merge
queue already has the pull request, `outcome` is `already-enabled`. An error does not fail it
either: it passes with a warning and `outcome` is `failed-open`.

## How it decides

The checks run in this order. The first that does not hold ends the run with a skip.

| #   | Check                                                                                                | Read with      |
| --- | ---------------------------------------------------------------------------------------------------- | -------------- |
| 1   | The event is `pull_request_target` or `pull_request`                                                 | the event      |
| 2   | The author is `dependabot[bot]`, and the pull request is open and not a draft                        | the event      |
| 3   | The `dependabot-auto-merge-semver` custom property is not `disabled`, and is a known value           | workflow token |
| 4   | `app-client-id` and `app-private-key` are not empty                                                  | inputs         |
| 5   | An App installation token can be minted for the repository                                           | App JWT        |
| 6   | A **repository** ruleset requires status checks on the base branch (inherited rulesets do not count) | workflow token |
| 7   | A CODEOWNERS file exists on the base branch (only its presence, the file is not read)                | workflow token |
| 8   | The head has not moved since the event, and auto-merge is allowed or the base has a merge queue      | App token      |
| 9   | The semver update type is at or below the custom property's level                                    | workflow token |

Then, as the App, it approves the pull request (once; it does not stack approvals) and:

- with a merge queue on the base, enables auto-merge with no method, so the queue takes it;
- when the pull request can merge now (`CLEAN`, `HAS_HOOKS`, `UNSTABLE`), merges it, because
  the API refuses auto-merge on such a pull request;
- otherwise enables auto-merge with the first allowed method: squash, merge, rebase.

The merge and auto-merge are pinned to the commit the run checked. A repository that allows
no merge method gets the approval, then a skip.

This is what `gh pr merge --auto` does. Nothing is checked out: every read is an API call.

### `dependabot-auto-merge-semver`

A single-select custom property on the repository.

| Value      | Merges                              |
| ---------- | ----------------------------------- |
| not set    | patch, minor and major (as `major`) |
| `major`    | patch, minor and major              |
| `minor`    | patch and minor                     |
| `patch`    | patch only                          |
| `disabled` | nothing                             |

The update type comes from the metadata block Dependabot writes into its commit message, as
`dependabot/fetch-metadata` reads it. A grouped update counts as its highest update type. A
dependency with no semver update type means a skip.

## Usage

As a ruleset-required workflow, see [`rulesets/`](rulesets/README.md) and
[`.github/workflows/pr-dependabot-auto-merge.yml`](.github/workflows/pr-dependabot-auto-merge.yml).
In a single repository:

```yaml
name: Dependabot auto-merge

on: pull_request_target

permissions:
  contents: read
  pull-requests: read

jobs:
  auto-merge:
    runs-on: ubuntu-slim
    timeout-minutes: 5
    steps:
      - uses: bje-actions/dependabot-auto-merge-ruleset@v1
        continue-on-error: true
        with:
          app-client-id: ${{ secrets.GH_APP_CLIENT_ID }}
          app-private-key: ${{ secrets.GH_APP_PRIVATE_KEY }}
```

`pull_request_target` is required: on `pull_request`, a Dependabot run gets no Actions secrets.
It is safe here because the action never checks out or runs pull request content.

The App needs **Contents: write** and **Pull requests: write**, and an installation on the
repository. It approves and merges as itself rather than as `GITHUB_TOKEN`, so the merge
triggers `push` workflows on the base branch, and the approval counts as a review by a
distinct identity.

### Inputs

| Input             | Default               | Description                                                                                                                                                                         |
| ----------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app-client-id`   | required              | Client ID of the GitHub App that approves and merges. Needs contents: write and pull-requests: write. When the value is empty (the secret is not set), the action skips and passes. |
| `app-private-key` | required              | Private key of the same GitHub App. When the value is empty (the secret is not set), the action skips and passes.                                                                   |
| `token`           | `${{ github.token }}` | Token for the read-only calls (custom property, branch rules, CODEOWNERS, commits). Needs `contents: read` and `pull-requests: read`.                                               |

### Outputs

| Output    | Description                                                                                 |
| --------- | ------------------------------------------------------------------------------------------- |
| `outcome` | `merged`, `auto-merge-enabled`, `enqueued`, `already-enabled`, `skipped`, or `failed-open`. |
| `reason`  | Why the action did what it did, or why it skipped or failed open.                           |

The same line goes to the job summary.

## License

MIT
