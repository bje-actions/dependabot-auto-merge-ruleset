# Rulesets

Both rulesets require `.github/workflows/dependabot-auto-merge-ruleset.yml` from this repository at
`refs/heads/main` on the default branch of every repository they target.

| File                                            | Scope                                          |
| ----------------------------------------------- | ---------------------------------------------- |
| `enterprise-dependabot-auto-merge-ruleset.json` | Every repository in every org of an enterprise |
| `org-dependabot-auto-merge-ruleset.json`        | Every repository in one org                    |

Both are `active`. `evaluate` exists only for enterprise rulesets, so an org outside an
enterprise has to require the check, and the workflow is built for that: the action never
fails, the step has `continue-on-error: true`, and the action gives up inside the job timeout.
Once `v1` exists, a pull request is never blocked by this check. A `@v1` that cannot be
resolved fails in setup and blocks, so create a ruleset only after the first release (see the
ADR's Consequences).

`repository_id` is this repository's. For an org or enterprise that cannot reach it (for
example, another enterprise), copy the workflow into a public repository it owns, keep
`uses: bje-actions/dependabot-auto-merge-ruleset@v1`, and set `repository_id` to that
repository.

Created by hand with the API, not managed in Terraform:

```bash
gh api -X POST enterprises/bje/rulesets --input rulesets/enterprise-dependabot-auto-merge-ruleset.json
gh api -X POST orgs/<org>/rulesets --input rulesets/org-dependabot-auto-merge-ruleset.json
```

The workflow reads the App from the `GH_APP_CLIENT_ID` and `GH_APP_PRIVATE_KEY` Actions
secrets, expected from the target repository's org. Whether a ruleset-required workflow gets
them is still open (ADR 001, "Open, to verify in the sandbox rollout"). Without them the check
passes with a notice.

A ruleset workflow ignores the file's own event filters, so the workflow runs on every pull
request; on anything but a Dependabot pull request it skips in a few seconds on `ubuntu-slim`.
A pull request that was open before the ruleset existed gets the check after its next push.
