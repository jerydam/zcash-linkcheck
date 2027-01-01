import type { RuleId, Severity } from "./types.ts";

export interface Rule {
  id: RuleId;
  title: string;
  severity: Severity;
  /** What triggers it. */
  what: string;
  /** Why it matters. */
  why: string;
  fix: string;
  sources: string[];
}

const ZIP = "https://zips.z.cash/zip-";
const NEW_ADDRESS =
  "Create a new unified address with an Orchard receiver in an up-to-date wallet, and publish it in place of this one. Don't try to convert the old address.";
export const FUNDS_SAFE =
  "Funds already received at the old address are not lost. Open the wallet that holds them and move them with that wallet's own migration.";
export const GUIDANCE_URL = `${ZIP}0219`;

export const RULES: Record<RuleId, Rule> = {
  ZLC001: {
    id: "ZLC001",
    title: "Most people can't pay this Sapling address",
    severity: "error",
    what: "A Sapling address (zs1), or a unified address whose only receiver is Sapling.",
    why: "The address is valid, but since the NU8 upgrade it can be paid only by someone who already holds funds in the old Sapling pool. Everyone else's payment fails.",
    fix: `${NEW_ADDRESS} ${FUNDS_SAFE}`,
    sources: [`${ZIP}0219`],
  },
  ZLC002: {
    id: "ZLC002",
    title: "Replaced by ZLC013",
    severity: "info",
    what: "No longer reported. It covered unified addresses with Sapling and transparent receivers but no Orchard receiver.",
    why: "It said most payments to these addresses fail, because wallets weren't allowed to skip the Sapling receiver. ZIP 316 changed on 29 December 2026 and now tells wallets to pay the transparent receiver instead.",
    fix: "See ZLC013, which covers the same addresses. The advice is the same: publish a new unified address with an Orchard receiver.",
    sources: [`${ZIP}0219`, `${ZIP}0316`],
  },
  ZLC003: {
    id: "ZLC003",
    title: "Sprout address can't receive new funds",
    severity: "error",
    what: "A Sprout address (zc).",
    why: "The Sprout pool closed to new money in November 2020, and current wallets don't support it.",
    fix: `${NEW_ADDRESS} ${FUNDS_SAFE}`,
    sources: [`${ZIP}0211`],
  },
  ZLC004: {
    id: "ZLC004",
    title: "This address has expired",
    severity: "error",
    what: "A unified address whose built-in expiry has passed, or is so close that a payment sent now could arrive too late.",
    why: "Wallets must refuse to pay an address after its expiry.",
    fix: "Create a fresh address in your wallet and publish it. If the page is hard to update, create one without an expiry.",
    sources: [`${ZIP}0316`],
  },
  ZLC005: {
    id: "ZLC005",
    title: "This address expires soon",
    severity: "warning",
    what: "A unified address that expires within 60 days.",
    why: "Wallets will refuse to pay it once it expires.",
    fix: "Replace it before that date with a fresh address, or with one that has no expiry.",
    sources: [`${ZIP}0316`],
  },
  ZLC006: {
    id: "ZLC006",
    title: "Broken zcash: payment link",
    severity: "error",
    what: "A zcash: link that breaks the payment link standard.",
    why: "Wallets must reject payment links that don't follow the standard, so the link or QR code does nothing.",
    fix: "Correct the link as described, then test it by opening it in a wallet.",
    sources: [`${ZIP}0321`],
  },
  ZLC007: {
    id: "ZLC007",
    title: "Test address where people pay",
    severity: "error",
    what: "A testnet address on a page or in text that asks for payment.",
    why: "Testnet coins have no value, and wallets holding real ZEC refuse to pay testnet addresses.",
    fix: "Replace it with a mainnet unified address from your real wallet.",
    sources: [`${ZIP}0316`],
  },
  ZLC008: {
    id: "ZLC008",
    title: "Call to a retired zcashd method",
    severity: "error",
    what: "Code calling a zcashd wallet method that its replacement, Zallet, doesn't provide. A method Zallet may still add is a warning.",
    why: "zcashd stopped on 18 July 2026, so this call no longer has a server to answer it, unless you use Zebra's temporary zcashd-compat mode.",
    fix: "Move the wallet to Zallet and switch to the replacement method.",
    sources: ["https://zcash.github.io/zallet/zcashd/rpc_status.html"],
  },
  ZLC009: {
    id: "ZLC009",
    title: "Depends on zcashd, which has stopped",
    severity: "error",
    what: "A zcashd Docker image, package, binary, config file, notification hook or REST address.",
    why: "Every zcashd node shut down at block 3,417,100 on 18 July 2026 and refuses to restart on its own.",
    fix: "Run Zebra or Zakura as the node. If you used the zcashd wallet, move wallet.dat to Zallet. Zebra can still run zcashd beside it in a temporary zcashd-compat mode; if you use that, plan to leave it.",
    sources: [
      "https://zcash.github.io/zcash/user/end-of-life.html",
      "https://github.com/ZcashFoundation/zebra/blob/main/book/src/user/zcashd-compat.md",
      "https://github.com/ZcashFoundation/zebra/blob/main/book/src/user/zcashd-api-migration-guide.md",
    ],
  },
  ZLC010: {
    id: "ZLC010",
    title: "Works, but payments are public",
    severity: "info",
    what: "An address that can only receive transparent payments.",
    why: "It can be paid, but anyone can see the amounts and the balance on the block chain.",
    fix: "Nothing is broken. For private payments, publish a unified address with an Orchard receiver.",
    sources: [`${ZIP}0316`],
  },
  ZLC011: {
    id: "ZLC011",
    title: "Affected by an upcoming change",
    severity: "notice",
    what: "An address or integration that a proposed or scheduled upgrade would affect.",
    why: "Nothing changes until the upgrade takes effect, and a proposal may never do so.",
    fix: "Making the change early avoids a rush later.",
    sources: ["https://forum.zcashcommunity.com/t/60414"],
  },
  ZLC012: {
    id: "ZLC012",
    title: "Possible secret or viewing key exposed",
    severity: "critical",
    what: "Text that looks like a Zcash spending key, viewing key or seed phrase.",
    why: "Anyone with a spending key or seed phrase can take the funds. Anyone with a viewing key can see the payments. The value is never stored or shown here.",
    fix: "If it is a spending key or seed phrase, move the funds to a new wallet yourself, right away, then remove it. Deleting it from the page isn't enough, because copies and history remain. If it is a viewing key you published on purpose, you can ignore this. Never send the key to anyone who offers to help.",
    sources: [`${ZIP}0032`],
  },
  ZLC013: {
    id: "ZLC013",
    title: "Most payments to this older unified address are public",
    severity: "warning",
    what: "A unified address with Sapling and transparent receivers but no Orchard receiver.",
    why: "Since NU8, only existing Sapling funds can pay its Sapling receiver. Other payments go to its transparent receiver, where anyone can see the amount. That rule dates from 29 December 2026, so wallets that haven't adopted it yet may refuse to pay.",
    fix: `${NEW_ADDRESS} ${FUNDS_SAFE}`,
    sources: [`${ZIP}0219`, `${ZIP}0316`],
  },
  ZLC014: {
    id: "ZLC014",
    title: "zcashd call that Zebra or Zallet rejects",
    severity: "error",
    what: "A getblock call with true or false as the detail level, or a z_sendmany call with a fixed fee or the LegacyCompat policy. A z_sendmany call without a policy is a notice.",
    why: "The method still exists, but zcashd's replacements are stricter about what you pass to it.",
    fix: "Change the argument as described.",
    sources: [
      "https://github.com/ZcashFoundation/zebra/blob/main/book/src/user/zcashd-api-migration-guide.md",
      "https://github.com/zcash/zallet/blob/main/zallet-core/src/components/json_rpc/methods/z_send_many.rs",
    ],
  },
};
