# zcash-linkcheck

Finds Zcash payment details and code that stopped working after network upgrades, explains each problem in plain
language, and gives the fix.

On 17 December 2026 the NU8 upgrade closed the Sapling pool to new money. A donation page that shows an old `zs1…`
address still looks fine, and its checksum is still correct, but most wallets can no longer pay it. Only people who
already hold Sapling funds can. In July 2026 `zcashd` stopped, along with every script and server that calls it. Nothing
on the page or in the code tells you.

This tool reads a public website, a public GitHub repo or a local folder and reports:

- addresses that can't be paid, or not by most people, in text, links, page code and QR codes
- `zcash:` payment links that wallets reject
- code, images, packages, config and notification hooks that depend on `zcashd`
- calls that still exist but that Zebra or Zallet reject, such as `getblock` with `true` or `z_sendmany` with a fixed fee
- private keys, viewing keys and seed phrases that seem to be exposed, by type and place only

> **Never share a seed phrase, private key or viewing key.** This tool never asks for one. Anyone who offers to move old
> funds for you is a scammer. Money already received at an old address is not lost.

## Quick start

You need [Node.js](https://nodejs.org) 24 or later and [pnpm](https://pnpm.io).

```bash
git clone https://github.com/jerydam/zcash-linkcheck && cd zcash-linkcheck
pnpm install && pnpm build:bundles
```

```bash
node packages/cli/dist/cli.js scan example.com
```

```bash
node packages/cli/dist/cli.js scan ./my-project --height 3720000
```

Local folders are checked on your machine. With `--height`, nothing touches the network. There is no telemetry.

| Command                              | What it does                                                     |
| ------------------------------------ | ---------------------------------------------------------------- |
| `scan <url \| owner/repo \| folder>` | Checks one target                                                |
| `address <address>`                  | Says who can pay an address                                      |
| `batch <file> --out <dir>`           | Checks a list slowly and politely, and can continue after a stop |
| `rules`                              | Lists all rules                                                  |
| `update-rules [file]`                | Saves the newest rules, see below                                |

Exit codes: `0` clean, `1` problems at the `--fail-on` level, `2` the check could not be completed. A partial scan without
findings also ends with `2`, so an unread site never passes as clean. Output formats: `text`, `json`, `sarif`, `markdown`.

Sites that show nothing without JavaScript need a browser: run `pnpm exec playwright install chromium`, or point
`ZLC_CHROMIUM` at an installed Chrome.

### Get new rules without a new version

An upgrade can be scheduled only days ahead, so the rules can be newer than the tool:

```bash
node packages/cli/dist/cli.js update-rules
```

This saves `.zcash-linkcheck.rules.json` and prints its SHA-256. Review it, commit it, and name it in `.zcash-linkcheck.json`:

```json
{ "rules": ".zcash-linkcheck.rules.json", "ignore": [] }
```

Every check then uses exactly that file, also offline, until you update it. A scan never downloads rules by itself. If the tool's own
rules are newer than the file, they apply, and the tool says so.

### Ignore a finding

Put `.zcash-linkcheck.json` in the scanned folder. Every entry needs a reason:

```json
{ "failOn": "error", "ignore": [{ "rule": "ZLC001", "path": "legacy/**", "reason": "Kept for old receipts" }] }
```

### GitHub Action

Copy [docs/examples/zcash-linkcheck.yml](docs/examples/zcash-linkcheck.yml) to `.github/workflows/`. It checks pushes, pull
requests and once a week, marks the changed lines, and needs no secrets. Pull requests from forks work too.

### Website

```bash
pnpm install && pnpm dev
```

This starts Postgres, sign-in, a mailbox, example sites, the worker and the website at <http://localhost:3000>. It needs no
accounts or keys, and throws everything away when you stop it. To run it for real, follow [docs/SETUP.md](docs/SETUP.md).

## Rules

`ZLC001` to `ZLC014`; run `rules` or open `/rules` on the website. What changed and when is in
[rules/upgrades.json](rules/upgrades.json), and every entry names its source. Only upgrades that are active create errors.
Matches in documentation count as warnings. Matches in test files and old posts are hidden unless you ask for them.

## Limits

- It sees what a site shows at that moment. It can't tell whether an address is yours, or whether you still have its keys.
- A site scan reads up to 21 pages in about 30 seconds, payment pages first. Pages behind a login or a bot check are not read.
- QR codes in SVG and WebP images are not decoded. If one looks like a payment code, the report says it wasn't checked.
- Code is matched by patterns, not run. Unusual ways of calling an RPC can be missed. Arguments are judged only when they are written
  out in the call or in a list just above it, not when they come from a variable or a settings file. The [benchmark](docs/BENCHMARK.md)
  measures false alarms, not missed problems.
- It doesn't recover or move funds.

## Work on it

`pnpm linkcheck` runs the tool from source. `pnpm check` runs what CI runs: formatting, lint, types, secret scan, dependency audit, unit and security tests, builds and
end-to-end tests. Run `pnpm exec playwright install chromium` once before. [PLAN.md](PLAN.md) explains the structure,
[docs/SOURCES.md](docs/SOURCES.md) the facts, and [docs/SECURITY.md](docs/SECURITY.md) the protections.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). False alarms and missed problems are the most useful reports.

## Credits

Address decoding and the question "who can pay this?" come from
[`zcash-send-guard`](https://www.npmjs.com/package/zcash-send-guard). This tool finds the addresses and explains the
answers. Bundled packages and their licences are listed in `THIRD_PARTY_LICENSES.txt` next to each bundle.

An independent project, not run or endorsed by any Zcash organisation. [MIT](LICENSE).
