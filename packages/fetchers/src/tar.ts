export interface TarEntry {
  path: string;
  size: number;
  /** Reads the content. Skipped automatically when not called. */
  read(): Promise<Buffer>;
}

const text = (b: Buffer, at: number, len: number): string => {
  const end = b.indexOf(0, at);
  return b.toString("utf8", at, end >= 0 && end < at + len ? end : at + len);
};

function octal(b: Buffer, at: number, len: number): number {
  if (b[at]! & 0x80) throw new Error("tar: oversized entry");
  const n = Number.parseInt(text(b, at, len).trim() || "0", 8);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("tar: bad number");
  return n;
}

/** True for a plain relative path that stays inside the archive. */
export const safePath = (p: string): boolean =>
  p !== "" && !p.startsWith("/") && !/^[A-Za-z]:/.test(p) && !p.includes("\\") && !p.includes("\0") && !p.split("/").includes("..");

/**
 * Reads regular files from a tar stream, in memory. Nothing is ever written to disk, links are ignored, and entries whose
 * path tries to leave the archive are reported through `onUnsafe`.
 */
export async function* readTar(src: AsyncIterable<Buffer>, onUnsafe: (path: string) => void): AsyncGenerator<TarEntry> {
  const it = src[Symbol.asyncIterator]();
  let buf: Buffer = Buffer.alloc(0);
  const fill = async (n: number): Promise<boolean> => {
    if (buf.length >= n) return true;
    const parts = [buf];
    let have = buf.length;
    while (have < n) {
      const { value, done } = await it.next();
      if (done) break;
      parts.push(value);
      have += value.length;
    }
    buf = Buffer.concat(parts);
    return have >= n;
  };
  const take = async (n: number): Promise<Buffer> => {
    if (!(await fill(n))) throw new Error("tar: cut off");
    const out = buf.subarray(0, n);
    buf = buf.subarray(n);
    return out;
  };
  const drop = async (n: number): Promise<void> => {
    while (n > 0) {
      if (buf.length === 0 && !(await fill(1))) throw new Error("tar: cut off");
      const k = Math.min(n, buf.length);
      buf = buf.subarray(k);
      n -= k;
    }
  };

  let longName: string | null = null;
  while (await fill(512)) {
    const h = await take(512);
    if (h.every((x) => x === 0)) return;
    const size = octal(h, 124, 12);
    const type = String.fromCharCode(h[156]!);
    const padded = Math.ceil(size / 512) * 512;
    if (type === "x" || type === "L" || type === "g") {
      if (size > 65_536) throw new Error("tar: oversized header");
      const body = (await take(padded)).subarray(0, size);
      if (type === "L") longName = text(body, 0, body.length);
      else if (type === "x") {
        for (let at = 0; at < body.length;) {
          const sp = body.indexOf(32, at);
          const len = Number(body.toString("latin1", at, sp));
          if (sp < 0 || !(len > 0)) break;
          const record = body.toString("utf8", sp + 1, at + len - 1);
          if (record.startsWith("path=")) longName = record.slice(5);
          at += len;
        }
      }
      continue;
    }
    const prefix = text(h, 257, 5) === "ustar" ? text(h, 345, 155) : "";
    const path: string = longName ?? (prefix ? `${prefix}/${text(h, 0, 100)}` : text(h, 0, 100));
    longName = null;
    if (type !== "0" && type !== "\0") {
      await drop(padded);
      continue;
    }
    if (!safePath(path)) {
      onUnsafe(path);
      await drop(padded);
      continue;
    }
    let used = false;
    yield {
      path,
      size,
      read: async () => {
        used = true;
        return Buffer.from((await take(padded)).subarray(0, size));
      },
    };
    if (!used) await drop(padded);
  }
}
