import { type Decoded, decodeRecipient, type SendContext, type Verdict, whoCanPay } from "zcash-send-guard";

type Verdicts = Partial<Record<"transparent" | "sapling" | "ironwood" | "coinbase", Verdict>>;

/** Validating a Sapling key is slow (patches/ makes it bearable), so results are remembered. */
class Memo<T> {
  private readonly map = new Map<string, T>();
  private readonly max: number;
  constructor(max: number) {
    this.max = max;
  }
  get(key: string, make: () => T): T {
    const known = this.map.get(key);
    if (known !== undefined) return known;
    const value = make();
    if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value!);
    this.map.set(key, value);
    return value;
  }
}
const decoded = new Memo<Decoded>(5000);
const verdicts = new Memo<Verdicts>(500);

export const decode = (address: string): Decoded => decoded.get(address, () => decodeRecipient(address));

/**
 * whoCanPay, asked once per kind of address. Its verdict depends on which receivers and expiries an address has, not on
 * the keys inside, so two addresses of the same shape always get the same answer.
 */
export function payability(address: string, d: Decoded & { ok: true }, ctx: Omit<SendContext, "funds">): Verdicts {
  const shape =
    d.kind === "unified"
      ? [d.prefix, Object.keys(d.receivers).join("+"), d.receivers.pq?.scheme, d.expiryHeight, d.expiryTime, d.unknownMustUnderstand.join("+")].join("/")
      : d.kind;
  const time = d.kind === "unified" && d.expiryTime !== undefined ? ctx.time : 0;
  return verdicts.get(`${shape}|${ctx.network}|${ctx.height}|${time}|${JSON.stringify(ctx.freezeHeights ?? {})}`, () => whoCanPay(address, ctx));
}
