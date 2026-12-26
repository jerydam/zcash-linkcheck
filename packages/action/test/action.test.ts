import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ADDR } from "../../core/test/helpers.ts";
import { FIXTURES } from "../../../test/site-server.ts";
import { annotations, main, parseDiff } from "../src/main.ts";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "zlc-action-"));
  dirs.push(d);
  return d;
};
const git = (cwd: string, ...a: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { cwd, stdio: "pipe" });

function checkout(fixture: string): string {
  const d = temp();
  cpSync(join(FIXTURES, "repos", fixture), d, { recursive: true });
  git(d, "init", "-q");
  git(d, "add", ".");
  git(d, "commit", "-qm", "first");
  return d;
}
async function act(cwd: string, env: Record<string, string> = {}) {
  const t = temp();
  const lines: string[] = [];
  const code = await main(
    {
      GITHUB_WORKSPACE: cwd,
      GITHUB_REPOSITORY: "o/r",
      RUNNER_TEMP: t,
      GITHUB_STEP_SUMMARY: join(t, "sum"),
      GITHUB_OUTPUT: join(t, "out"),
      INPUT_HEIGHT: "3715220",
      ...env,
    },
    (s) => lines.push(s),
  );
  const read = (f: string) => {
    try {
      return readFileSync(join(t, f), "utf8");
    } catch {
      return "";
    }
  };
  const start = lines.findIndex((l) => l.startsWith("::stop-commands::"));
  return { code, lines, notes: lines.slice(0, Math.max(0, start)), summary: read("sum"), out: read("out"), sarif: read("zcash-linkcheck.sarif") };
}

describe("action", () => {
  it("passes a clean and a Bitcoin-only repo without annotations", async () => {
    for (const f of ["clean", "bitcoin-only", "vectors"]) expect(await act(checkout(f)), f).toMatchObject({ code: 0, notes: [] });
  });
  it("fails on a broken repo, with a summary, outputs and SARIF, and needs no token", async () => {
    const r = await act(checkout("broken"), { GITHUB_EVENT_NAME: "schedule" });
    expect(r.code).toBe(1);
    expect(r.notes.some((l) => l.startsWith("::error file=docker-compose.yml,line=3,title=ZLC009"))).toBe(true);
    expect(r.summary).toMatch(/^# Zcash check/);
    expect(r.out).toMatch(/problems=[1-9]/);
    const results = JSON.parse(r.sarif).runs[0].results as { locations: { physicalLocation: { artifactLocation: { uri: string } } }[] }[];
    expect(results.map((x) => x.locations[0]!.physicalLocation.artifactLocation.uri)).toContain("src/wallet.py");
  });
  it("annotates only changed lines on pull requests and pushes", async () => {
    const d = checkout("broken");
    appendFileSync(join(d, "README.md"), `\nOr send to ${ADDR.uaSaplingT}\n`);
    git(d, "commit", "-qam", "second");
    for (const kind of ["pull_request", "push"]) {
      const r = await act(d, { GITHUB_EVENT_NAME: kind });
      expect(r.code).toBe(1);
      expect(r.notes).toHaveLength(1);
      expect(r.notes[0]).toMatch(/^::error file=README.md,line=5,title=ZLC002/);
    }
  });
  it("honours the threshold, the config file and a sub-folder", async () => {
    const d = checkout("broken");
    expect((await act(d, { "INPUT_FAIL-ON": "never" })).code).toBe(0);
    writeFileSync(join(d, ".zcash-linkcheck.json"), JSON.stringify({ failOn: "never" }));
    expect((await act(d)).code).toBe(0);
    expect((await act(d, { INPUT_PATH: "src" })).notes[0]).toContain("file=src/wallet.py");
    expect((await act(d, { INPUT_PATH: "../" })).code).toBe(2);
    expect((await act(d, { "INPUT_FAIL-ON": "sometimes" })).code).toBe(2);
  });
  it("can't be tricked into workflow commands by scanned content", () => {
    const f = {
      ruleId: "ZLC006",
      severity: "error",
      title: "t",
      subject: "a\n::set-output name=x::y",
      explanation: "e",
      fix: "f",
      locations: [{ path: "a,b:c\n::error::x", surface: "production_code", via: "source" }],
    };
    const [line] = annotations([f as never], "", null);
    expect(line).not.toContain("\n");
    expect(line).toContain("file=a%2Cb%3Ac%0A%3A%3Aerror%3A%3Ax,line=1");
  });
  it("reads diffs, including content that looks like a header", () => {
    const m = parseDiff(
      "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1,2 @@\n+++ b/evil\n+b\n@@ -9,2 +10,0 @@\n-c\ndiff --git a/y b/y\n--- a/y\n+++ /dev/null\n@@ -1 +0,0 @@\n-z",
    );
    expect([...m]).toEqual([["x", [[1, 2]]]]);
  });
});
