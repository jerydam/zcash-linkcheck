# Contributing

Bug reports, false alarms and missed problems are all welcome. For a security problem, use
[private vulnerability reporting](https://github.com/jerydam/zcash-linkcheck/security/advisories/new), not an issue.

**Never post a seed phrase, private key or viewing key**, not even an old one. Give its type and where you found it.

This project takes the [`librustzcash` style guides](https://github.com/zcash/librustzcash/blob/main/CONTRIBUTING.md#styleguides) as
its main reference. The rules below say how they apply to a TypeScript project.

## Set up

You need Node.js 24 or later and pnpm.

```bash
pnpm install && pnpm exec playwright install chromium
```

`pnpm dev` starts the website, the worker and a throwaway database. `pnpm check` runs everything CI runs.

## Report a false alarm or a missed problem

Open an issue with the rule (such as `ZLC001`), the smallest text or code that shows it, and what you expected. Please don't
name a third party's site or repo in public if it has a problem that isn't fixed. Tell its owner first.

`node scripts/owner-notes.ts <batch-folder>` drafts those private messages from `batch` results. It sends nothing. Check every finding
yourself first.

## Commits and branches

- One commit is one change that makes sense alone, and `pnpm check` passes on it. No "work in progress" commits.
- The title is short and says what changes. The body says why, unless that is obvious.
- Fix review comments in the commit they belong to, so that the history stays clean.
- Fix a bug with a test that fails without the fix, ideally in a commit before it.
- Name everyone who worked on a commit with `Co-Authored-By:`. That includes AI tools.
- If `main` moved and there is a conflict, rebase your branch. Pull requests are merged with a merge commit.
- Open a draft pull request early if you like. Mark it ready when CI passes.

## Code

- **Types:** make wrong states impossible to write down. Prefer unions with a `kind` or `status` over several booleans. No `any`.
- **No hidden effects:** `packages/core` never reads the network, the disk or the clock. Pass in the height and the time.
- **Errors:** a scan never throws at its caller. A problem becomes the status of the report, with a reason a person can read.
- **An unread page is never "clean":** anything that was skipped must show up in the coverage.
- **Secrets:** report the type and place of a key, never its value. This also holds for logs, errors, tests and snapshots.
- **Network:** all requests go through `packages/fetchers/src/net.ts`, which blocks private addresses.

## Rules and upgrades

- A rule needs a source: a ZIP, a release note or an official announcement, listed in `docs/SOURCES.md`.
- Add at least one test that must match and one similar case that must not.
- Dates and heights of upgrades belong in `rules/`, not in code.
- After a change in `rules/`, raise the version in `rules/upgrades.json` and run `pnpm rules:pack`. Once it is on `main`, everyone who
  runs `update-rules` gets it.

## Dependencies

Every new dependency needs a reason. Changes to a dependency are offered to its authors.
