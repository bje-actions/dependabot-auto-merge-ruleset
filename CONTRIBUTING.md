# Contributing

`README.md` holds only what a consumer needs. `docs/adr/` records why the action works the way
it does.

## Development

```bash
pnpm install     # also installs the lefthook pre-commit hooks
pnpm test        # vitest with coverage, 100% thresholds
pnpm typecheck
pnpm lint
pnpm build       # writes dist/, which is committed; CI refuses a stale dist
```

Commits and pull request titles follow Conventional Commits; the title becomes the squash
commit and decides the release version. Never commit with `--no-verify`.

## Releases

Releases are cut by [`brianespinosa/release-action`](https://github.com/brianespinosa/release-action)
on every push to `main`: the next semver comes from the conventional-commit squash titles since
the last tag (`feat` minor, `feat(scope)!:` major, `fix`, `docs`, `refactor` and `perf` patch;
`chore`, `ci`, `test`, `style` and `build` do not release), and the `v1` and `v1.N` alias tags
move with each release. Squash merge is the only merge method enabled on this repository, which
that workflow requires.

`.github/workflows/dependabot-auto-merge-ruleset.yml` uses `@v1`, so a release reaches every
repository the ruleset targets on the next pull request there. The rulesets require that
workflow file at `refs/heads/main`, so a change to the file itself reaches them as soon as it
merges, before any release.

## Marketplace

The Marketplace validates `action.yml` at the release's commit: the description must be under
125 characters, and `branding` takes a Feather icon name and one of nine named colors.
