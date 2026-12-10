# CLAUDE.md

Refer to `README.md` for what the action does. Refer to `CONTRIBUTING.md` for development and
releases, and to `docs/adr/001-ruleset-deployment.md` for the reasons. `src/CLAUDE.md` gives a
map of the modules. `.claude/rules/` contains the rules that apply to one part of the tree.

- The action must never fail. Do not call `core.setFailed`, and do not let `run()` throw an
  error. A ruleset requires it on every pull request, often as `active`. A failure blocks
  merges everywhere.
- Never check out the repository in the action or the ruleset workflow. Every read is an API call.
- Use Conventional Commits. The PR title is the squash commit and sets the release version. Each
  release moves the `v1` tag. Because of this, put all changes for one issue in one PR.
- Never use `--no-verify`.
- Do not use em-dashes in any written output.
