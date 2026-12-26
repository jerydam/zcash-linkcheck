import { lstat, readdir, readFile } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";
import { docFormat, fileKind, skipDirectory, toText } from "./files.ts";
import { readQr } from "./images.ts";
import { emptyCoverage, type Sink, type SourceResult } from "./source.ts";

/** Reads a file or folder. Follows no links and never leaves the folder. */
export async function readLocal(root: string, sink: Sink, ignoreFiles: ReadonlySet<string> = new Set()): Promise<SourceResult> {
  const coverage = emptyCoverage();
  const missed = (path: string, reason: string) => void coverage.missed.push({ path, reason });
  const one = async (full: string, shown: string, size: number): Promise<void> => {
    const kind = fileKind(shown, size);
    if (kind === "skip") return void coverage.skipped++;
    if (kind === "too_large") return missed(shown, "larger than 1 MB");
    let data: Buffer;
    try {
      data = await readFile(full);
    } catch {
      return missed(shown, "can't be read");
    }
    if (kind === "image") {
      coverage.scanned++;
      const text = readQr(data);
      if (text) sink({ path: shown, kind: "file", format: "text", text: "", qr: [{ text, image: shown }] });
      return;
    }
    const text = toText(shown, data);
    if (text === null) return void coverage.skipped++;
    coverage.scanned++;
    sink({ path: shown, kind: "file", format: docFormat(shown), text });
  };
  const walk = async (dir: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return missed(relative(root, dir) || ".", "can't be read");
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, e.name);
      const shown = relative(root, full).split(sep).join("/");
      if (e.isDirectory()) {
        if (!skipDirectory(shown)) await walk(full);
      } else if (e.isFile() && !ignoreFiles.has(shown)) await one(full, shown, (await lstat(full)).size);
    }
  };
  const st = await lstat(root);
  if (st.isDirectory()) await walk(root);
  else if (st.isFile()) await one(root, basename(root), st.size);
  else return { status: "failed", reason: "that is not a file or folder", coverage };
  return { status: coverage.missed.length ? "partial" : "complete", coverage };
}
