import { APP } from "@zcash-linkcheck/core";

const severity = { type: "string", enum: ["critical", "error", "warning", "notice", "info"] };
const error = (description: string) => ({ description, content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } });

export const openapi = (site: string) => ({
  openapi: "3.1.0",
  info: {
    title: `${APP.name} API`,
    version: "1",
    description: "Start a scan of a public website or GitHub repo and read its report. No key needed. Scans are limited to 20 an hour per address.",
    license: { name: "MIT", identifier: "MIT" },
  },
  servers: [{ url: site }],
  paths: {
    "/api/v1/scans": {
      post: {
        operationId: "createScan",
        summary: "Start a scan",
        description: "Asking for the same target again within 15 minutes returns the scan that already exists.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["target"],
                properties: { target: { type: "string", maxLength: 2000, examples: ["https://example.com", "owner/repo"] } },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "A recent scan of this target already exists",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Created" } } },
          },
          "202": { description: "The scan was accepted", content: { "application/json": { schema: { $ref: "#/components/schemas/Created" } } } },
          "400": error("The target can't be scanned"),
          "403": error("The owner asked not to be scanned"),
          "429": error("Too many scans"),
          "503": error("Too many scans are waiting"),
        },
      },
    },
    "/api/v1/scans/{id}": {
      get: {
        operationId: "getScan",
        summary: "Read a scan",
        description: "Ask again every few seconds until the status is no longer queued or running.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": {
            description: "The scan, with its report once it has finished",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Scan" } } },
          },
          "404": error("No such scan, or it has expired"),
        },
      },
    },
  },
  components: {
    schemas: {
      Error: {
        type: "object",
        required: ["error"],
        properties: { error: { type: "object", required: ["code", "message"], properties: { code: { type: "string" }, message: { type: "string" } } } },
      },
      Created: {
        type: "object",
        required: ["id", "url", "apiUrl"],
        properties: { id: { type: "string" }, url: { type: "string", format: "uri" }, apiUrl: { type: "string", format: "uri" } },
      },
      Scan: {
        type: "object",
        required: ["id", "status", "target", "createdAt", "expiresAt", "report"],
        properties: {
          id: { type: "string" },
          status: {
            type: "string",
            enum: ["queued", "running", "complete", "partial", "blocked", "timed_out", "failed"],
            description: "Only complete means everything was read. A partial scan without findings is not a clean result.",
          },
          target: { type: "string" },
          createdAt: { type: "string", format: "date-time" },
          expiresAt: { type: "string", format: "date-time" },
          report: { oneOf: [{ $ref: "#/components/schemas/Report" }, { type: "null" }] },
        },
      },
      Report: {
        type: "object",
        required: ["status", "height", "coverage", "findings", "hidden"],
        properties: {
          ruleVersion: { type: "string" },
          status: { type: "string" },
          statusReason: { type: "string" },
          height: {
            type: "object",
            properties: {
              height: { type: "integer" },
              source: { type: "string", enum: ["live", "supplied", "last-known"] },
              asOf: { type: "string" },
              note: { type: "string" },
            },
          },
          coverage: {
            type: "object",
            properties: {
              scanned: { type: "integer" },
              skipped: { type: "integer" },
              missed: { type: "array", items: { type: "object", properties: { path: { type: "string" }, reason: { type: "string" } } } },
              pages: { type: "array", items: { type: "string" } },
              note: { type: "string" },
            },
          },
          findings: { type: "array", items: { $ref: "#/components/schemas/Finding" } },
          hidden: { type: "integer", description: "Matches in test files and old posts that were left out" },
        },
      },
      Finding: {
        type: "object",
        required: ["ruleId", "severity", "confidence", "title", "subject", "explanation", "fix", "sources", "locations", "fingerprint"],
        properties: {
          ruleId: { type: "string", pattern: "^ZLC\\d{3}$" },
          severity,
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          title: { type: "string" },
          subject: { type: "string", description: "What was found. For a possible secret, only its type." },
          explanation: { type: "string" },
          fix: { type: "string" },
          sources: { type: "array", items: { type: "string", format: "uri" } },
          locations: {
            type: "array",
            items: {
              type: "object",
              required: ["path", "surface", "via"],
              properties: {
                path: { type: "string" },
                line: { type: "integer" },
                surface: { type: "string", enum: ["live_payment", "production_code", "documentation", "test_fixture", "history"] },
                via: { type: "string", enum: ["text", "attribute", "script", "uri", "qr", "source"] },
                snippet: { type: "string", description: "Untrusted text from the scanned site. Escape it before you show it." },
              },
            },
          },
          upgradeId: { type: "string" },
          height: { type: "integer" },
          ruleVersion: { type: "string" },
          fingerprint: { type: "string" },
        },
      },
    },
  },
});
