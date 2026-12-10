# Rulesets

Both rulesets require `.github/workflows/dependabot-auto-merge-ruleset.yml` from this repository at
`refs/heads/main` on the default branch of every repository they target.

| File                                            | Scope                                          |
| ----------------------------------------------- | ---------------------------------------------- |
| `enterprise-dependabot-auto-merge-ruleset.json` | Every repository in every org of an enterprise |
| `org-dependabot-auto-merge-ruleset.json`        | Every repository in one org                    |

Both are `active`. Only enterprise rulesets have `evaluate` mode. Because of this, an org
outside an enterprise must require the check. The workflow has three features for this. The
action never fails, the step has `continue-on-error: true`, and the action stops before the job
timeout. After `v1` exists, this check never blocks a pull request.

If GitHub cannot resolve `@v1`, the job fails in setup and blocks. Because of this, create a ruleset only
after the first release (refer to the ADR's Consequences).

`repository_id` is the ID of this repository. An org or enterprise can have no access to this
repository (for example, another enterprise). In that case, copy the workflow into a public
repository that it owns. Keep `uses: bje-actions/dependabot-auto-merge-ruleset@v1`, and set
`repository_id` to that repository.

Create the rulesets by hand with the API. Terraform does not manage them:

```bash
gh api -X POST enterprises/bje/rulesets --input rulesets/enterprise-dependabot-auto-merge-ruleset.json
gh api -X POST orgs/<org>/rulesets --input rulesets/org-dependabot-auto-merge-ruleset.json
```

The workflow reads the App from the `BJE_MERGE_APP_CLIENT_ID` and `BJE_MERGE_APP_PK` secrets. It
runs on `pull_request`, so a Dependabot run reads the Dependabot secrets of the target org. Put
the secrets in the Dependabot store of each org. This question is still open: does a workflow
that a ruleset requires get them (ADR 001, "Open, to verify in the sandbox rollout")? Without
them, the check passes with a notice.

A ruleset workflow does not use the event filters in the file. Because of this, the workflow
runs on every pull request. On a pull request that is not from Dependabot, it skips in a few
seconds on `ubuntu-slim`. A pull request that was open before the ruleset existed gets the
check after its next push.
