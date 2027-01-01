export type RuleId =
  "ZLC001" | "ZLC002" | "ZLC003" | "ZLC004" | "ZLC005" | "ZLC006" | "ZLC007" | "ZLC008" | "ZLC009" | "ZLC010" | "ZLC011" | "ZLC012" | "ZLC013" | "ZLC014";

export type Severity = "critical" | "error" | "warning" | "notice" | "info";
export const SEVERITIES: readonly Severity[] = ["critical", "error", "warning", "notice", "info"];

export type Confidence = "high" | "medium" | "low";

export type Surface = "live_payment" | "production_code" | "documentation" | "test_fixture" | "history";

/** How a match was found. */
export type Via = "text" | "attribute" | "script" | "uri" | "qr" | "source";

export interface Document {
  /** URL, or path relative to the scanned root. Shown in reports. */
  path: string;
  kind: "web" | "file";
  format: "html" | "text";
  text: string;
  /** Decoded QR codes found in images on this page or in this file. */
  qr?: { text: string; image: string }[];
}

export interface Location {
  path: string;
  line?: number;
  surface: Surface;
  via: Via;
  /** Short, redacted excerpt. Untrusted: escape before display. */
  snippet?: string;
}

export interface Finding {
  ruleId: RuleId;
  severity: Severity;
  confidence: Confidence;
  title: string;
  /** What was found: an address, method or image name. Never a secret. */
  subject: string;
  explanation: string;
  fix: string;
  sources: string[];
  locations: Location[];
  /** The upgrade registry entry behind the finding, if any. */
  upgradeId?: string;
  height: number;
  ruleVersion: string;
  /** Stable across scans of the same target. */
  fingerprint: string;
}

export interface HeightInfo {
  height: number;
  /** "live": two sources agreed. "supplied": given by the user. "last-known": sources failed or disagreed. */
  source: "live" | "supplied" | "last-known";
  asOf: string;
  note?: string;
}

export type ScanStatus = "complete" | "partial" | "blocked" | "timed_out" | "failed";

export interface Coverage {
  scanned: number;
  /** Things we wanted to read but could not. Any entry makes a scan partial. */
  missed: { path: string; reason: string }[];
  /** Things skipped by design, such as binaries. */
  skipped: number;
  /** Pages read on a website. Lets a partial scan show which old findings it could have seen. */
  pages?: string[];
  /** What was read, when that needs saying, such as a page limit. */
  note?: string;
}

export interface Report {
  tool: string;
  toolVersion: string;
  ruleVersion: string;
  target: string;
  targetType: "url" | "github" | "local" | "address";
  status: ScanStatus;
  statusReason?: string;
  startedAt: string;
  finishedAt: string;
  height: HeightInfo;
  coverage: Coverage;
  findings: Finding[];
  /** Matches in test fixtures and history that were left out. */
  hidden: number;
  /** Findings removed by the config file, with the reason given there. */
  ignored: { ruleId: RuleId; subject: string; reason: string }[];
}
