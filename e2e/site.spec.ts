import http from "node:http";
import AxeBuilder from "@axe-core/playwright";
import { type APIRequestContext, type Browser, expect, type Page, test } from "@playwright/test";
import pg from "pg";
import { ADDR, saplingKey } from "../packages/core/test/helpers.ts";

const SITES = 54332;
const MAIL = "http://127.0.0.1:54330";
const site = (name: string, path = "") => `http://${name}.test:${SITES}${path}`;
let n = 0;
/** Each test counts as its own visitor, so the scan limit doesn't mix them up. */
const visitor = () => ({ "x-test-ip": `10.1.${process.pid % 250}.${++n}` });

async function scan(page: Page, target: string) {
  await page.goto("/");
  await page.getByLabel("Website or GitHub repo").fill(target);
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await page.waitForURL(/\/scan\/[\w-]{32}$/);
  await expect(page.locator(".summary")).toBeVisible({ timeout: 40_000 });
}
async function lastLink(request: APIRequestContext, email: string): Promise<string> {
  const mails = (await (await request.get(MAIL)).json()) as { to: string[]; text: string }[];
  return /https?:\S+token_hash=\S+/.exec(mails.filter((x) => x.to[0] === email && x.text.startsWith("Sign in")).at(-1)!.text)![0];
}
async function signIn(page: Page, request: APIRequestContext, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send link" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();
  await page.goto(await lastLink(request, email));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
}
const sql = async (text: string, args: unknown[] = []) => {
  const c = new pg.Client("postgres://postgres:postgres@127.0.0.1:54329/postgres");
  await c.connect();
  try {
    return await c.query(text, args);
  } finally {
    await c.end();
  }
};
const newPage = async (browser: Browser, o = {}) => (await browser.newContext({ extraHTTPHeaders: visitor(), ...o })).newPage();

test.beforeEach(async ({ context }) => context.setExtraHTTPHeaders(visitor()));

test("scans a broken site and shows what to fix", async ({ page }) => {
  await scan(page, site("broken"));
  await expect(page.locator(".summary")).toHaveClass(/bad/);
  await expect(page.locator(".summary h2")).toContainText("2 problems, 1 warning");
  await expect(page.getByRole("heading", { name: "Most people can't pay this Sapling address" })).toBeVisible();
  await expect(page.getByText("Old funds are not lost")).toBeVisible();
  await expect(page.getByText("Never share your seed phrase")).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("a clean site, a partial scan and a failed scan never look alike", async ({ browser }) => {
  const [a, b, c] = await Promise.all([newPage(browser), newPage(browser), newPage(browser)]);
  await Promise.all([scan(a, site("clean")), scan(b, site("missing-page")), scan(c, "http://no-such-name.invalid/")]);
  await expect(a.locator(".summary.good h2")).toHaveText("No problems found");
  for (const p of [b, c]) {
    await expect(p.locator(".summary.none h2")).toHaveText("The check failed");
    await expect(p.locator(".summary.good")).toHaveCount(0);
  }
  await expect(c.getByText("could not be found")).toBeVisible();
});

test("finds addresses that only a browser or a QR reader can see", async ({ browser }) => {
  const [a, b] = await Promise.all([newPage(browser), newPage(browser)]);
  await Promise.all([scan(a, site("js-only")), scan(b, site("qr-only"))]);
  for (const p of [a, b]) await expect(p.locator(".summary h2")).toContainText("1 problem");
  await expect(b.getByText("in a QR code").first()).toBeVisible();
});

test("refuses private addresses with a clear message and keeps what was typed", async ({ page }) => {
  await page.goto("/");
  const box = page.getByLabel("Website or GitHub repo");
  await box.fill("http://localhost:22");
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await expect(page.locator(".hero [role=alert]")).toContainText("can't be scanned");
  await expect(box).toHaveValue("http://localhost:22");
  await scan(page, "http://169.254.169.254/");
  await expect(page.locator(".summary")).toContainText("private or reserved network");
});

test("checks an address in the browser without sending it", async ({ page }) => {
  await page.goto("/");
  const sent: string[] = [];
  page.on("request", (r) => sent.push(`${r.url()} ${r.postData() ?? ""}`));
  const check = async (a: string) => {
    await page.getByLabel("Zcash address").fill(a);
    await page.getByRole("button", { name: "Check address" }).click();
  };
  const answer = page.locator(".answer");
  await check(ADDR.uaOrchard);
  await expect(answer).toContainText("People can pay this address");
  await check(ADDR.zs1);
  await expect(answer).toContainText("Most people can't pay this Sapling address");
  await check("zs1nonsense");
  await expect(answer).toContainText("mistyped");
  await check(saplingKey());
  await expect(answer).toContainText("looks like a secret key");
  await expect(page.getByLabel("Zcash address")).toHaveValue("");
  expect(sent.filter((s) => s.includes(ADDR.zs1) || s.includes(ADDR.uaOrchard) || s.includes("secret-extended"))).toEqual([]);
});

test("API: starts a scan once, reports status, and explains errors", async ({ request }) => {
  const headers = visitor();
  const post = (data: unknown) => request.post("/api/v1/scans", { data, headers });
  const target = site("clean", "/about");
  const [a, b] = await Promise.all([post({ target }), post({ target })]);
  const one = (await a.json()) as { id: string };
  expect([a.status(), b.status()].sort()).toEqual([200, 202]);
  expect(((await b.json()) as { id: string }).id).toBe(one.id);
  await expect
    .poll(async () => ((await (await request.get(`/api/v1/scans/${one.id}`)).json()) as { status: string }).status, { timeout: 30_000 })
    .toBe("complete");
  expect((await post({ target: "file:///etc/passwd" })).status()).toBe(400);
  expect((await request.post("/api/v1/scans", { data: "{", headers: { ...headers, "content-type": "application/json" } })).status()).toBe(400);
  expect((await request.get("/api/v1/scans/nope")).status()).toBe(404);
  const spec = (await (await request.get("/api/v1/openapi.json")).json()) as { openapi: string; paths: object };
  expect(spec.openapi).toBe("3.1.0");
  expect(Object.keys(spec.paths)).toEqual(["/api/v1/scans", "/api/v1/scans/{id}"]);
  const limited = { "x-test-ip": "10.9.9.9" };
  const codes = await Promise.all(
    Array.from({ length: 21 }, () => request.post("/api/v1/scans", { data: { target }, headers: limited }).then((r) => r.status())),
  );
  expect(codes.filter((c) => c === 429)).toHaveLength(1);
});

test("a new scan wakes the worker, and the daily call needs its secret", async ({ page, request }) => {
  const calls = async () => Number(await (await request.get("http://127.0.0.1:54333/count")).text());
  const before = await calls();
  await scan(page, site("clean", "/donate"));
  await expect.poll(calls).toBeGreaterThan(before);
  expect((await request.get("/api/cron/wake")).status()).toBe(401);
  expect((await request.get("/api/cron/wake", { headers: { authorization: "Bearer wrong" } })).status()).toBe(401);
  expect((await request.get("/api/cron/wake", { headers: { authorization: "Bearer local-only" } })).status()).toBe(200);
});

test("sign in, watch, get an alert, show a badge, unsubscribe and delete the account", async ({ page, request }) => {
  const email = "owner@example.com";
  const set = (path: string) =>
    new Promise<void>((ok) =>
      http.request({ host: "127.0.0.1", port: SITES, path, headers: { host: "changing.test" } }, (r) => r.resume().on("end", ok)).end(),
    );
  const alerts = async () =>
    ((await (await request.get(MAIL)).json()) as { to: string[]; subject: string; text: string }[]).filter(
      (x) => x.to[0] === email && !x.text.startsWith("Sign in"),
    );
  const rescan = () => sql("update monitors set next_scan_at = now()");

  await signIn(page, request, email);
  await page.getByLabel("Watch a site or repo").fill(site("changing"));
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByText("The first check starts within a few minutes")).toBeVisible();
  await expect(async () => {
    await page.reload();
    await expect(page.locator(".state.good")).toHaveText("No problems", { timeout: 500 });
  }).toPass();
  expect(await alerts()).toEqual([]);

  await set("/break");
  await rescan();
  await expect.poll(async () => (await alerts()).map((x) => x.subject), { timeout: 30_000 }).toEqual([`New Zcash problem on changing.test:${SITES}`]);
  await page.reload();
  await expect(page.locator(".state.bad")).toHaveText("Needs attention");
  await expect(page.getByText("Email, Sent")).toBeVisible();

  await page.getByRole("link", { name: "History" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await page.getByLabel("Show a public badge").check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByAltText("Badge")).toBeVisible();
  const badge = (await page.getByAltText("Badge").getAttribute("src"))!;
  expect(await (await request.get(badge)).text()).toContain("needs attention");

  const link = /Stop these emails: (\S+)/.exec((await alerts())[0]!.text)![1]!;
  await page.goto(link);
  await page.getByRole("button", { name: "Stop emails" }).click();
  await expect(page.getByText("You won't get any more alert emails")).toBeVisible();
  await set("/repair");
  await rescan();
  await expect(async () => {
    await page.goto("/dashboard");
    await expect(page.locator(".state.good")).toBeVisible({ timeout: 500 });
  }).toPass();
  expect(await alerts()).toHaveLength(1);

  const latest = await page.getByRole("link", { name: "Latest report" }).getAttribute("href");
  await page.getByLabel('Type "delete" to confirm').fill("no");
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByText('Type the word "delete" first')).toBeVisible();
  await page.getByLabel('Type "delete" to confirm').fill("delete");
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByText("Your account is deleted")).toBeVisible();
  expect((await sql("select 1 from auth.users where email = $1", [email])).rowCount).toBe(0);
  expect((await request.get(latest!)).status()).toBe(404);
  expect((await request.get(badge)).status()).toBe(404);
  await page.goto("/dashboard");
  await page.waitForURL("**/login");
});

test("one account can't open another's history, and a link works once", async ({ browser, request }) => {
  const [a, b] = await Promise.all([newPage(browser), newPage(browser)]);
  await signIn(a, request, "a@example.com");
  const used = await lastLink(request, "a@example.com");
  await a.getByLabel("Watch a site or repo").fill(site("clean"));
  await a.getByRole("button", { name: "Add" }).click();
  const href = (await a.getByRole("link", { name: "History" }).getAttribute("href"))!;
  await signIn(b, request, "b@example.com");
  await b.goto(href);
  await expect(b.getByRole("heading", { name: "Page not found" })).toBeVisible();
  const c = await newPage(browser);
  await c.goto(used);
  await c.getByRole("button", { name: "Sign in" }).click();
  await expect(c.getByText("expired or was already used")).toBeVisible();
});

test("a script in a scanned page never runs in the report", async ({ page }) => {
  let ran = false;
  page.on("dialog", (d) => {
    ran = true;
    void d.dismiss();
  });
  const report = {
    tool: "t",
    toolVersion: "0",
    ruleVersion: "t",
    target: "https://x.example/<script>alert(1)</script>",
    targetType: "url",
    status: "partial",
    statusReason: "<img src=x onerror=alert(1)>",
    startedAt: "",
    finishedAt: "",
    height: { height: 1, source: "supplied", asOf: "2026-12-26" },
    coverage: { scanned: 1, skipped: 0, missed: [{ path: "<script>alert(1)</script>", reason: "<b>x</b>" }] },
    findings: [
      {
        ruleId: "ZLC006",
        severity: "error",
        confidence: "high",
        title: "t",
        subject: '"><img src=x onerror=alert(1)>',
        explanation: "e",
        fix: "f",
        sources: ["javascript:alert(1)"],
        locations: [{ path: "javascript:alert(1)", surface: "live_payment", via: "uri", snippet: "<script>alert(1)</script>" }],
        height: 1,
        ruleVersion: "t",
        fingerprint: "f",
      },
    ],
    hidden: 0,
    ignored: [],
  };
  const id = "x".repeat(32);
  await sql(
    "insert into scans (public_id, target, target_key, target_type, status, report, finished_at) values ($1, $2, $2, 'url', 'partial', $3, now()) on conflict do nothing",
    [id, report.target, JSON.stringify(report)],
  );
  await page.goto(`/scan/${id}`);
  await expect(page.locator(".summary")).toContainText("This check is incomplete");
  await expect(page.locator(".summary.good")).toHaveCount(0);
  expect(await page.locator('main img, main a[href^="javascript"], main script:not([nonce])').count()).toBe(0);
  expect(ran).toBe(false);
});

test("sends strict security headers", async ({ request }) => {
  const r = await request.get("/");
  const csp = r.headers()["content-security-policy"]!;
  expect(csp).toContain("default-src 'none'");
  expect(csp).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic';/);
  expect(csp).toContain("frame-ancestors 'none'");
  expect(r.headers()).toMatchObject({ "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "x-frame-options": "DENY" });
  expect(r.headers()["x-powered-by"]).toBeUndefined();
  expect((await request.get(`/scan/${"y".repeat(32)}`)).headers()["x-robots-tag"]).toContain("noindex");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`every page passes the accessibility check and fits 360 px, ${colorScheme}`, async ({ browser, request }) => {
    test.setTimeout(120_000);
    const page = await newPage(browser, { colorScheme, viewport: { width: 360, height: 740 } });
    const errors: string[] = [];
    page.on("console", (x) => x.type() === "error" && !/404/.test(x.text()) && errors.push(x.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    const look = async (name: string) => {
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(
        violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(" ")}`),
        name,
      ).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name} width`).toBeLessThanOrEqual(360);
    };
    for (const path of [
      "/",
      "/upgrades",
      "/rules",
      "/rules/ZLC001",
      "/docs",
      "/privacy",
      "/responsible-use",
      "/login",
      "/unsubscribe?token=x",
      "/nothing-here",
    ]) {
      await page.goto(path);
      await look(path);
    }
    await scan(page, site("broken"));
    await look("report");
    await signIn(page, request, `${colorScheme}@example.com`);
    await page.getByLabel("Watch a site or repo").fill(site("broken"));
    await page.getByRole("button", { name: "Add" }).click();
    await expect(page.locator(".monitors li")).toHaveCount(1);
    await look("dashboard");
    await page.getByRole("link", { name: "History" }).click();
    await page.waitForURL(/dashboard\/.+/);
    await look("history");
    expect(errors).toEqual([]);
  });
}

test("works with the keyboard alone", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Website or GitHub repo")).toBeFocused();
  await page.keyboard.type(site("clean"));
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/scan\//);
  await expect(page.locator(".summary.good")).toBeVisible({ timeout: 40_000 });
});
