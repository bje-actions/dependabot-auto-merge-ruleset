# CLAUDE.md

See `README.md` for what the action does, `CONTRIBUTING.md` for development and releases, and
`docs/adr/001-ruleset-deployment.md` for why. `src/CLAUDE.md` maps the modules; `.claude/rules/`
holds the rules that apply to one part of the tree.

- The action must never fail: no `core.setFailed`, no thrown error out of `run()`. A ruleset
  requires it on every pull request, often as `active`, and a failure blocks merges everywhere.
- Never check out the repository in the action or the ruleset workflow. Every read is an API call.
- Conventional Commits; the PR title is the squash commit and drives the release version. Every
  release moves the `v1` tag, so one issue's changes ship as one PR.
- Never `--no-verify`.
- No em-dashes in any written output.
