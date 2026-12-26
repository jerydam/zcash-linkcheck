# Plan: zcash-linkcheck

Finds Zcash payment details and code that stopped working after network upgrades, explains each problem in
plain language, gives the exact fix, and keeps watch.

## Corrections to the brief

Every fact was checked against its source on 2026-12-25 ([docs/SOURCES.md](docs/SOURCES.md)). The main facts
held. These details differ from the brief or add to it:

1. **Zebra is not the only successor to the zcashd node.** The zcashd README names Zebra _and_ Zakura as node
   replacements, with Zallet as the wallet. Fix text mentions both.
2. **Zallet's status table is currently in sync.** Issue 884 is closed. At commit `6017537` every method the table
   calls implemented is in the registry, and none it calls missing is registered. We still store the registry
   result separately, so later drift is visible.
3. **"Not planned" is different from "omitted".** Zallet documents four states. Omitted and not planned are errors
   here; not yet implemented is a warning, because the method may still ship.
4. **ZIP 219, ZIP 280 and ZIP 316 Revision 2 are still marked Draft**, although NU8 is active on mainnet. The chain
   is the authority for activation, so the rules are active, and the document status is recorded.
5. **Blocks are now 25 seconds apart** (ZIP 218, since NU7), not 75. "Expires within 60 days" is therefore about
   207,360 blocks.
6. **The Sapling pause is still undecided.** Two advisory polls run from 23 December 2026 to 5 January 2027 and
   miners have a separate sentiment poll. No block height has been published. It is stored as `proposed`, with no height.
7. **`zcash-send-guard` 2.5.0 has a newer verdict set than 2.1.0**: `pool_closed`, `cannot_verify_expiry`,
   `unsupported_address`, `closedHeights` and post-quantum receivers. It reports an address as expired slightly
   early, when a payment sent now could confirm after the expiry.
8. **Post-quantum receivers exist since NU8** (ZIP 273). A `tu` address holding only one is payable but transparent,
   so it falls under ZLC010, not an error.

## Architecture

```
rules/*.json ──► packages/core ──► packages/cli ──► packages/action
                     ▲   ▲
packages/fetchers ───┘   └── apps/web (address check runs in the browser)
        ▲                         │ creates jobs, reads reports
        └──── apps/worker ◄── Postgres (Supabase): jobs, reports, monitors, deliveries
```

- **core** is pure: text in, findings out. No network, filesystem or clock access; time and height are arguments.
  Address decoding and payability come only from `zcash-send-guard`.
- **fetchers** turns a URL, repo or folder into documents for core. All outbound traffic, including webhooks and
  headless Chromium, passes one network guard that resolves, checks and pins the IP.
- **worker** is the only process that fetches user-supplied targets. The website never does.
- **Queue:** a `jobs` table claimed with `FOR UPDATE SKIP LOCKED`, with leases, retries and an idempotency key.
- **Database access:** server code connects to Postgres directly. Requests for a user run as the `authenticated` role
  with that user's JWT claims, so row-level security applies to our own queries too.
- **No build step in development.** Node runs the TypeScript directly; esbuild bundles the CLI and Action.

## How a finding is decided

1. Extract candidates with linear-time tokenising, never a backtracking expression.
2. Decode with `zcash-send-guard`. No valid checksum, no finding.
3. Classify the place: live payment surface, production code, documentation, test fixture, or history.
4. Ask who can pay it at the given height. Rules read the verdicts, not address prefixes.
5. Apply the upgrade registry: only an `active` entry at or below the height can produce an error.
6. Merge duplicates, redact secrets, sort by severity.

Errors in documentation are reported as warnings. Fixtures and history are hidden unless asked for.

## Phases

| Phase | Contents                                                                 | Exit check                                                            |
| ----- | ------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| 1     | Core, rules, registry, reports, CLI for addresses and local paths        | Unit, boundary, vector and property tests                             |
| 2     | Network guard, web and GitHub fetchers, QR, Chromium, `batch`, benchmark | A security test per protection; manual review of every reported error |
| 3     | GitHub Action                                                            | Runs against fixture repos                                            |
| 4     | Database, API, website, worker                                           | End-to-end scan and report                                            |
| 5     | Sign-in, monitors, alerts, webhooks, badges, deletion                    | Row-level security and end-to-end tests                               |
| 6     | Accessibility, performance, Docker, CI, docs                             | All checks from a clean clone                                         |

## Constraints on this machine

There is no Docker here. Local development and tests use real Postgres binaries through `embedded-postgres`, plus a
small local stand-in for Supabase Auth and Resend. The Dockerfile is written but can't be built here; the final
report says so.
