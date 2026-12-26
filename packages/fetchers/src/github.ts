import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import { docFormat, fileKind, toText } from "./files.ts";
import { readQr } from "./images.ts";
import { FetchError, limited, safeStream } from "./net.ts";
import { emptyCoverage, type Sink, type SourceOptions, type SourceResult } from "./source.ts";
import { readTar } from "./tar.ts";

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const NOT_OWNERS = /^(?:orgs|topics|features|marketplace|settings|sponsors|search|about|pricing)$/i;
const MAX_PACKED = 150_000_000;
const MAX_UNPACKED = 500_000_000;
const MAX_FILES = 30_000;
const MAX_IMAGES = 60;

export interface Repo {
  owner: string;
  name: string;
}

/** Recognises github.com URLs and the short form owner/name. */
export function parseRepo(target: string): Repo | null {
  const m = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/?#]+)\/([^/?#]+)/i.exec(target) ?? /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9_.-]{1,100})$/.exec(target);
  if (!m) return null;
  const owner = m[1]!;
  const name = m[2]!.replace(/\.git$/, "");
  if (!NAME.test(owner) || !NAME.test(name) || /^\.+$/.test(name) || NOT_OWNERS.test(owner)) return null;
  return { owner, name };
}

/** Streams the default branch of a public repo. Nothing in it is written to disk, run, installed or built. */
export async function readGithub(repo: Repo, sink: Sink, o: SourceOptions, archiveBase = "https://codeload.github.com"): Promise<SourceResult> {
  const coverage = emptyCoverage();
  const missed = (path: string, reason: string) => void coverage.missed.push({ path, reason });
  let images = 0;
  const url = `${archiveBase}/${repo.owner}/${repo.name}/tar.gz/HEAD`;
  try {
    return await safeStream(
      url,
      { policy: o.policy, timeoutMs: o.budgetMs, ...(o.signal ? { signal: o.signal } : {}), before: (u) => o.limiter.wait(u.host) },
      async (body, res): Promise<SourceResult> => {
        if (res.status === 404) return { status: "failed", reason: "the repo doesn't exist, is empty or is private", coverage };
        if (res.status === 403 || res.status === 429 || res.status === 451)
          return { status: "blocked", reason: `GitHub answered with status ${res.status}`, coverage };
        if (res.status !== 200) return { status: "failed", reason: `GitHub answered with status ${res.status}`, coverage };
        const packed = Readable.from(limited(body, MAX_PACKED));
        const gunzip = createGunzip();
        packed.on("error", (e) => gunzip.destroy(e));
        for await (const e of readTar(limited(packed.pipe(gunzip), MAX_UNPACKED), (p) => missed(p.slice(0, 200), "unsafe path in the archive"))) {
          const path = e.path.slice(e.path.indexOf("/") + 1);
          if (coverage.scanned >= MAX_FILES) {
            missed("(rest of the repo)", `more than ${MAX_FILES.toLocaleString("en-US")} files`);
            break;
          }
          const kind = fileKind(path, e.size);
          if (kind === "too_large") missed(path, "larger than 1 MB");
          else if (kind === "skip" || (kind === "image" && ++images > MAX_IMAGES)) coverage.skipped++;
          else if (kind === "image") {
            const text = readQr(await e.read());
            coverage.scanned++;
            if (text) sink({ path, kind: "file", format: "text", text: "", qr: [{ text, image: path }] });
          } else {
            const text = toText(path, await e.read());
            if (text === null) coverage.skipped++;
            else {
              coverage.scanned++;
              sink({ path, kind: "file", format: docFormat(path), text });
            }
          }
        }
        return { status: coverage.missed.length ? "partial" : "complete", coverage };
      },
    );
  } catch (e) {
    const f = e instanceof FetchError ? e : new FetchError("network", "the archive could not be read");
    if (coverage.scanned > 0) {
      missed("(rest of the repo)", f.message);
      return { status: "partial", reason: f.message, coverage };
    }
    return { status: f.code === "timeout" ? "timed_out" : "failed", reason: f.message, coverage };
  }
}
