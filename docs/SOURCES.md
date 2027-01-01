# Sources

Where a source disagrees with the project brief, the source wins. All were checked on **2026-12-25**.

## Network rules

| Fact                                                                                                 | Source                                                                                                                       | Result                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NU8 activated on mainnet at block 3,685,000 (testnet 4,726,000)                                      | [ZIP 280](https://zips.z.cash/zip-0280), [Zebra 8.0.0 release](https://github.com/ZcashFoundation/zebra/releases/tag/v8.0.0) | Confirmed. Expected 03:22 UTC on 17 December 2026; the chain was at about 3,715,200 when checked. ZIP 280 is still marked Draft.                                     |
| From NU8 no new value enters Sapling, and wallets must not fund Sapling outputs from outside Sapling | [ZIP 219](https://zips.z.cash/zip-0219)                                                                                      | Confirmed. Still marked Draft. Sapling-to-Sapling payments remain allowed.                                                                                           |
| Wallets should not create new unified addresses with a Sapling receiver                              | [ZIP 219](https://zips.z.cash/zip-0219)                                                                                      | Confirmed.                                                                                                                                                           |
| A sender must use the most preferred receiver it supports                                            | [ZIP 316](https://zips.z.cash/zip-0316)                                                                                      | Confirmed. Changed on 2026-12-29: a sender leaves out a receiver that another rule forbids it to pay, so after NU8 it uses the transparent one (checked 2026-12-30). |
| `zu`/`tu` prefixes; expiry items 0xE0 (height) and 0xE1 (time)                                       | [ZIP 316](https://zips.z.cash/zip-0316)                                                                                      | Confirmed. Revision 2 is marked Draft. Viewing key prefixes are `uview`/`uivk` (Revision 0) and `uvf`/`uvi` (Revision 2).                                            |
| `zcash:` URI grammar                                                                                 | [ZIP 321](https://zips.z.cash/zip-0321)                                                                                      | Confirmed. Sprout recipients and memos to transparent recipients are not allowed.                                                                                    |
| No new value into Sprout since Canopy, block 1,046,400                                               | [ZIP 211](https://zips.z.cash/zip-0211), [ZIP 251](https://zips.z.cash/zip-0251)                                             | Confirmed.                                                                                                                                                           |
| Orchard receivers are paid into the Ironwood pool since NU6.3, block 3,428,143                       | [ZIP 258](https://zips.z.cash/zip-0258), [forum announcement](https://forum.zcashcommunity.com/t/56557)                      | Confirmed. "Your address does not change."                                                                                                                           |
| Blocks are 25 seconds apart since NU7, block 3,543,405                                               | [ZIP 218](https://zips.z.cash/zip-0218), [ZIP 259](https://zips.z.cash/zip-0259)                                             | Added; not in the brief.                                                                                                                                             |

## zcashd

| Fact                                              | Source                                                                                                                                                                 | Result                                                                                                                                        |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| zcashd stopped on 18 July 2026 at block 3,417,100 | [zcashd End of Life page](https://zcash.github.io/zcash/user/end-of-life.html), [`deprecation.h`](https://github.com/zcash/zcash/blob/master/src/deprecation.h)        | Confirmed; the constants in the code give the same height.                                                                                    |
| Replacements                                      | [zcashd README](https://github.com/zcash/zcash)                                                                                                                        | Differs from the brief: Zebra and Zakura for the node, Zallet for the wallet.                                                                 |
| Status of each wallet method                      | [Zallet status table](https://zcash.github.io/zallet/zcashd/rpc_status.html)                                                                                           | 61 rows, stored in `rules/rpc-methods.json`.                                                                                                  |
| Methods Zallet really registers                   | [`methods.rs`](https://github.com/zcash/zallet/blob/60175376b95cbab0cb833b6d3258b236aba390c8/zallet-core/src/components/json_rpc/methods.rs) at `6017537` (2026-12-20) | No drift from the table. [Issue 884](https://github.com/zcash/zallet/issues/884) is closed.                                                   |
| zcashd can still run beside Zebra for a while     | [Zebra: zcashd-compat mode](https://github.com/ZcashFoundation/zebra/blob/main/book/src/user/zcashd-compat.md) (checked 2026-12-26)                                    | Added; not in the brief. Zebra calls it a temporary workaround. Files that mention this mode are not reported, and ZLC008 and ZLC009 name it. |

## Arguments, hooks and REST

Checked on 2027-01-01 against the source code of Zebra at `42a0218` (2026-12-22) and Zallet at `95515b6` (2026-12-31).

| Fact                                                          | Source                                                                                                                                                                          | Result                                                                                                                                        |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `getblock` takes a number as its detail level, not a boolean  | [Zebra's migration guide](https://github.com/ZcashFoundation/zebra/blob/main/book/src/user/zcashd-api-migration-guide.md), `zebra-rpc/src/methods.rs` (`verbosity: Option<u8>`) | Confirmed. `getblockheader` and `getrawmempool` do take a boolean.                                                                            |
| `z_sendmany` rejects every fee except null                    | [`z_send_many.rs`](https://github.com/zcash/zallet/blob/main/zallet-core/src/components/json_rpc/methods/z_send_many.rs)                                                        | Confirmed. A fee of 0 is rejected too.                                                                                                        |
| `LegacyCompat` is rejected, and no policy means `FullPrivacy` | `parse_privacy_policy` in Zallet's `payments.rs`                                                                                                                                | Confirmed.                                                                                                                                    |
| Replacements for ZMQ and the notification hooks               | Zebra's migration guide                                                                                                                                                         | Confirmed for Zebra.                                                                                                                          |
| `walletnotify` in Zallet                                      | Zebra's guide says done; [Zallet's own docs](https://github.com/zcash/zallet/blob/main/book/src/cli/migrate-zcash-conf.md) and changelog say accepted but ignored               | **The sources disagree.** Zallet's code warns that the option isn't implemented, so our advice says so. Check again with each Zallet release. |
| No REST interface                                             | Zebra's migration guide                                                                                                                                                         | Zebra lists it as undecided.                                                                                                                  |

## NU9

[Draft deployment ZIP](https://github.com/zcash/zips/pull/1629) and [Hinoki announcement](https://zakura.com/pq/hinoki/). No block height
is set. Reports about both say that Ironwood funds stay usable and no new pool is created. The two pages themselves have not been read in
full yet, so read them before this entry becomes `scheduled`. Stored as `proposed`; it affects no rule.

## Proposed Sapling pause

[Proposal](https://forum.zcashcommunity.com/t/60414), [poll explanation](https://forum.zcashcommunity.com/t/60477),
[miner poll](https://forum.zcashcommunity.com/t/60513) and the
[draft freeze ZIP](https://github.com/zcash/zips/pull/1540). Undecided when checked. The polls close on 5 January 2027
and are non-binding, and no block height has been published. Stored as `proposed` with no height, so it can't produce an
error and no freeze height is passed to `zcash-send-guard`.

## Libraries

[`zcash-send-guard`](https://www.npmjs.com/package/zcash-send-guard) 3.0.0 (MIT, no dependencies). README, types and
decoder source read from the published package.

## Test vectors

From [zcash-test-vectors](https://github.com/zcash/zcash-test-vectors) at
`6a879331667069e13b206aef42d8713fc9011ecf`: `unified_address`, `unified_address_r2`, `unified_full_viewing_keys`,
`unified_incoming_viewing_keys`, `unified_viewing_keys_r2` and `zip_0320`. Copied unchanged into
`packages/core/test/vectors/`. ZIP 321 examples come from the ZIP itself.

## Block height sources

Blockchair, CipherScan and the Hosh lightwalletd monitor each answered without a key when checked. See
`rules/heights.json`.
