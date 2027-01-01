# Changelog

## 0.1.0 (not released yet)

First release on npm, and the first tag for the GitHub Action.

### Checks

- New rule `ZLC014`: calls that Zebra or Zallet reject although `zcashd` accepted them. `getblock` with `true` or `false`, and
  `z_sendmany` with a fixed fee or the `LegacyCompat` policy. A missing policy is a notice, and only in code that still expects `zcashd`.
- `ZLC009` names each notification hook (`blocknotify`, `walletnotify`, `txexpirynotify`, `alertnotify`) and ZMQ topic with its
  replacement, and finds calls to the `/rest/` interface.
- Config templates such as `zcash.conf.j2` and `zcashd.conf.example` are recognised.
- Addresses labelled as Zclassic, Horizen or another coin that shares Zcash's old formats are no longer reported.
- One very long line, as in minified code, no longer makes a scan take minutes.

### Rules

- `update-rules` saves the newest rules as a file you can review and commit. Use it with `--rules`, the `rules` setting or the
  Action's `rules` input.
- NU9 is listed as proposed. It has no block height, and it affects no check.
