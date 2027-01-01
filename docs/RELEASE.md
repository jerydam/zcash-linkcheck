# Release

## The first version

npm can trust a workflow only for a package that exists, so the first version is published by hand.

1. On `main`, run `pnpm check`. Put the date in `CHANGELOG.md`.
2. Sign in to npm with two-factor authentication on: `npm login`.
3. Pack and look at the contents:

   ```bash
   pnpm build:bundles && pnpm --dir packages/cli pack --pack-destination /tmp
   tar -tzf /tmp/zcash-linkcheck-0.1.0.tgz
   ```

4. Publish: `npm publish /tmp/zcash-linkcheck-0.1.0.tgz`.
5. On npmjs.com, open the package's settings and add a trusted publisher: GitHub Actions, `jerydam/zcash-linkcheck`, workflow `release.yml`,
   environment `release`.
6. On GitHub, create the environment `release` under **Settings > Environments**, and make yourself a required reviewer.
7. Tag it: `git tag v0.1.0 && git push origin v0.1.0`. The workflow sees that the version is on npm and only creates the GitHub release.
8. Only now change the README to `npx zcash-linkcheck` and `docs/examples/zcash-linkcheck.yml` to `@v0.1.0`.

## Every later version

1. Raise the version in `package.json`, `packages/cli/package.json` and `packages/core/src/config.ts`. Update `CHANGELOG.md`.
2. Run `pnpm build:bundles` and commit, so that the Action carries the same version.
3. Tag the commit and push the tag. Approve the run on GitHub.

## New rules without a new version

Change `rules/`, raise the version in `rules/upgrades.json`, run `pnpm rules:pack` and `pnpm build:bundles`, and merge to `main`.
`update-rules` picks it up from there.
