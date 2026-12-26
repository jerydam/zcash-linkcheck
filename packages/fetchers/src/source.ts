import type { Coverage, Document, ScanStatus } from "@zcash-linkcheck/core";
import type { HostLimiter, NetPolicy } from "./net.ts";

/** Receives documents as they are read, so a whole repo is never held in memory. */
export type Sink = (doc: Document) => void;

export interface SourceResult {
  status: ScanStatus;
  reason?: string;
  coverage: Coverage;
}
export interface SourceOptions {
  policy: NetPolicy;
  limiter: HostLimiter;
  /** Wall-clock limit for reading the target. */
  budgetMs: number;
  signal?: AbortSignal;
  /** Path to a Chromium binary. Without one, JavaScript-only pages are reported as not checked. */
  chromium?: string | undefined;
}
export const emptyCoverage = (): Coverage => ({ scanned: 0, missed: [], skipped: 0 });
