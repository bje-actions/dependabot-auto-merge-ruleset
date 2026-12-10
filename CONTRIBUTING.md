# Contributing

`README.md` contains only the information that a consumer needs. `docs/adr/` tells why the
action operates as it does.

## Development

```bash
pnpm install     # also installs the lefthook pre-commit hooks
pnpm test        # vitest with coverage, 100% thresholds
pnpm typecheck
pnpm lint
pnpm build       # writes dist/, which is committed; CI refuses a stale dist
```

Commits and pull request titles use Conventional Commits. The title becomes the squash commit
and sets the release version. Never commit with `--no-verify`.

## Releases

[`brianespinosa/release-action`](https://github.com/brianespinosa/release-action) makes a
release on every push to `main`. The next semver comes from the conventional-commit squash
titles after the last tag. A `feat` gives a minor release, and `feat(scope)!:` gives a major
release. `fix`, `docs`, `refactor` and `perf` give a patch release. `chore`, `ci`, `test`,
`style` and `build` do not make a release. The `v1` and `v1.N` alias tags move with each
release.

Squash merge is the only merge method that this repository allows. The release workflow
requires this.

`.github/workflows/dependabot-auto-merge-ruleset.yml` uses `@v1`. Because of this, a release
reaches each repository that the ruleset targets at the next pull request there. The rulesets
require that workflow file at `refs/heads/main`. Because of this, a change to the file itself
reaches them immediately when it merges, before a release.

## Marketplace

The Marketplace checks `action.yml` at the commit of the release. The description must be less
than 125 characters. `branding` takes a Feather icon name and one of nine named colors.
