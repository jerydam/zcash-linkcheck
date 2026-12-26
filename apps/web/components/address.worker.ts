import { type AddressCheck, checkAddress, findSecrets, HEIGHT_CONFIG, RULES } from "@zcash-linkcheck/core";

export type AddressAnswer = {
  kind: "good" | "bad" | "secret" | "testnet" | "issues";
  receivers: string[];
  issues: { id: string; severity: string; title: string; why: string; fix: string }[];
};

const answer = (kind: AddressAnswer["kind"], c?: AddressCheck, issues: AddressAnswer["issues"] = []): AddressAnswer => ({
  kind,
  receivers: c?.receivers ?? [],
  issues,
});

// Checking an address takes up to a second of arithmetic, so it runs beside the page and not in it.
self.onmessage = (e: MessageEvent<string>) => {
  const text = e.data
    .trim()
    .replace(/^zcash:/i, "")
    .split("?")[0]!;
  const reply = (a: AddressAnswer) => (self as unknown as Worker).postMessage(a);
  if (findSecrets(e.data).length) return reply(answer("secret"));
  const c = checkAddress(text, { height: HEIGHT_CONFIG.lastKnown.height, time: Math.floor(Date.now() / 1000) });
  if (!c.valid) return reply(answer("bad"));
  if (c.network === "test") return reply(answer("testnet", c));
  const issues = c.issues
    .filter((i) => i.ruleId !== "ZLC011" || c.issues.length === 1)
    .map((i) => {
      const r = RULES[i.ruleId];
      return { id: i.ruleId, severity: r.severity, title: r.title, why: i.detail ? `${r.why} ${i.detail}` : r.why, fix: r.fix };
    });
  reply(answer(issues.length ? "issues" : "good", c, issues));
};
