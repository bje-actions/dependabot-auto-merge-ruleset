# Dependabot auto-merge ruleset

This GitHub Action approves Dependabot pull requests as a GitHub App. It also enables
auto-merge on them. Its design lets an **org or enterprise ruleset require it** on every pull
request.

It is not a quality gate. It never fails. When a check below is not true, the action passes.
It gives a notice that tells why, and its `outcome` output is `skipped`. When auto-merge or the
merge queue already has the pull request, `outcome` is `already-enabled`. An error also does
not make it fail. It passes with a warning, and `outcome` is `failed-open`.

## How it decides

The checks run in this sequence. The first check that is not true stops the run with a skip.
A skip with the mark "takes back" first cancels what this App set up on the pull request
before (refer to [Take back an auto-merge](#take-back-an-auto-merge)).

| #   | Check                                                                                                     | Read with      |
| --- | --------------------------------------------------------------------------------------------------------- | -------------- |
| 1   | The event is `pull_request` or `pull_request_target`                                                      | the event      |
| 2   | The author is `dependabot[bot]`, and the pull request is open and not a draft                             | the event      |
| 3   | The `dependabot-auto-merge-semver` custom property is a known value                                       | workflow token |
| 4   | `app-client-id` and `app-private-key` are not empty                                                       | inputs         |
| 5   | The action can mint an App installation token for the repository                                          | App JWT        |
| 6   | The custom property is not `disabled` (takes back)                                                        | App token      |
| 7   | A **repository** ruleset requires status checks on the base branch (inherited rulesets do not count)      | workflow token |
| 8   | Each code owner rule has a ruleset ID, that ruleset has no status checks, and the App is `exempt`         | App token      |
| 9   | A CODEOWNERS file exists on the base branch (the action finds the file but does not read it)              | workflow token |
| 10  | The head did not move after the event, and the repository allows auto-merge or the base has a merge queue | App token      |
| 11  | The commits have a semver update type (takes back)                                                        | workflow token |
| 12  | The semver update type is at or below the custom property's level (takes back)                            | workflow token |

On a `disabled` repository, checks 4 and 5 still run. But a skip there shows `disabled` as the
reason and gives no warning.

Then the action approves the pull request as the App. It does not approve again when it
already approved the current head. Then it does one of these steps:

- If the base has a merge queue, it enables auto-merge with no merge method. The queue then
  takes the pull request.
- If the pull request can merge now (`CLEAN`, `HAS_HOOKS`, `UNSTABLE`), it merges the pull
  request. The API rejects auto-merge on this type of pull request.
- If not, it enables auto-merge with the first merge method that the repository allows. The
  sequence is squash, merge, rebase.

The merge and the auto-merge apply only to the commit that the run checked. If a new commit
lands after the approval, the result is a skip. If it lands after the last read, the API
rejects the call and the result is `failed-open`. A repository that allows no merge method gets
the approval, then a skip.

This is what `gh pr merge --auto` does. The action does not check out the repository. Each
read is an API call.

### Code owner review

An App cannot be a code owner. Thus a ruleset rule that requires a code owner review stops
auto-merge and the merge queue. Check 8 reads each ruleset that has this rule. For each ruleset,
it passes only when these conditions are true:

- The API gives the ruleset ID for the rule.
- The same ruleset does not also require status checks.
- The App is `exempt` from the ruleset (`current_user_can_bypass` is `exempt` for the App token).

If not, the action skips. It does not approve or enable auto-merge. It also does not take back an
earlier auto-merge or queue entry, because a code owner can still approve. When the rule has a
ruleset ID, the job summary gives the fix. Refer to
[`rulesets/README.md`](rulesets/README.md#code-owner-review).

The action does not find a code owner review that classic branch protection requires. In that
case, it approves and enables auto-merge, and auto-merge waits for a code owner.

### Take back an auto-merge

Dependabot can rebuild a pull request in place. A patch update that this App set to auto-merge
can then become a major update.

If the head did not move, a "takes back" check turns off an auto-merge that this App enabled.
It also removes the pull request from a merge queue, if this App put it there. The skip reason
tells what the action took back. The action does not change an auto-merge or a queue entry
that a person set up. The action does not remove its approval from before.

### `dependabot-auto-merge-semver`

This is a single-select custom property on the repository.

| Value      | Merges                              |
| ---------- | ----------------------------------- |
| not set    | patch, minor and major (as `major`) |
| `major`    | patch, minor and major              |
| `minor`    | patch and minor                     |
| `patch`    | patch only                          |
| `disabled` | nothing                             |

The update type comes from the metadata block that Dependabot writes in its commit message.
The action reads it as `dependabot/fetch-metadata` reads it. A grouped update counts as its
highest update type. A dependency with no semver update type causes a skip.

## Usage

For a workflow that a ruleset requires, refer to [`rulesets/`](rulesets/README.md) and
[`.github/workflows/dependabot-auto-merge-ruleset.yml`](.github/workflows/dependabot-auto-merge-ruleset.yml).
For one repository:

```yaml
name: Dependabot auto-merge ruleset

on: pull_request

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
          app-client-id: ${{ secrets.BJE_MERGE_APP_CLIENT_ID }}
          app-private-key: ${{ secrets.BJE_MERGE_APP_PK }}
```

Use `pull_request`. GitHub blocks `pull_request_target` in public repositories by default. On
`pull_request`, a Dependabot run reads Dependabot secrets, not Actions secrets. So put the App
secrets in the Dependabot secret store. The action never checks out or runs content from the
pull request.

The App needs **Contents: write** and **Pull requests: write**. It also needs an installation
on the repository. It approves and merges as itself, not as `GITHUB_TOKEN`. Because of this,
the merge starts `push` workflows on the base branch. Also, the approval counts as a review
from a different identity.

### Inputs

| Input             | Default               | Description                                                                                                                                                                                |
| ----------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app-client-id`   | required              | The client ID of the GitHub App that approves and merges. The App needs contents: write and pull-requests: write. If the value is empty (there is no secret), the action skips and passes. |
| `app-private-key` | required              | The private key of the same GitHub App. If the value is empty (there is no secret), the action skips and passes.                                                                           |
| `token`           | `${{ github.token }}` | The token for the read-only calls (custom property, branch rules, CODEOWNERS, commits). It needs `contents: read` and `pull-requests: read`.                                               |

### Outputs

| Output    | Description                                                                                 |
| --------- | ------------------------------------------------------------------------------------------- |
| `outcome` | `merged`, `auto-merge-enabled`, `enqueued`, `already-enabled`, `skipped`, or `failed-open`. |
| `reason`  | Why the action did what it did, or why it skipped or failed open.                           |

A skipped or failed-open run also writes a job summary. It has the heading `Dependabot auto-merge
ruleset`, then one line: `⚠️ Skipped: <reason>` or `⚠️ Failed open: <reason>`. A code owner skip
(check 8) adds paragraphs with the cause after the line. When the rule has a ruleset ID, they
also give the fix. The `reason` output does not include them. The other four outcomes write no
job summary.

## License

MIT
