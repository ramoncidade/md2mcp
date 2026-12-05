import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { evaluateCors, parseAllowedOrigins } from "../src/cors.js";
import { createCloudflareWorkerHandler } from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_CORE_SRC_DIR = path.resolve(__dirname, "../../mcp-core/src");

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = path.join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      results.push(...collectTsFiles(fullPath));
    } else if (entry.endsWith(".ts")) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("Portability boundary enforcement", () => {
  it("keeps @md2mcp/mcp-core free of Cloudflare and Node-specific imports", () => {
    const files = collectTsFiles(MCP_CORE_SRC_DIR);
    expect(files.length).toBeGreaterThan(0);

    const importExportSpecifier =
      /(?:import|export)\s+(?:type\s+)?[\s\S]*?from\s+["']([^"']+)["']/g;
    const dynamicImportSpecifier = /import\(\s*["']([^"']+)["']\s*\)/g;

    for (const file of files) {
      const content = readFileSync(file, "utf8");
      const specifiers = [
        ...Array.from(content.matchAll(importExportSpecifier), (m) => m[1] ?? ""),
        ...Array.from(content.matchAll(dynamicImportSpecifier), (m) => m[1] ?? ""),
      ];

      for (const spec of specifiers) {
        expect(spec).not.toMatch(/cloudflare|wrangler|miniflare|workerd/i);
        expect(spec).not.toMatch(/^node:/);
      }
    }
  });
});

describe("Cloudflare Worker CORS policy", () => {
  it("parses valid allowlist origins and rejects wildcards or malformed values", () => {
    const allowed = parseAllowedOrigins(
      "https://docs.example.com, *, invalid-url, http://localhost:4321/path"
    );
    expect(allowed.has("https://docs.example.com")).toBe(true);
    expect(allowed.has("http://localhost:4321")).toBe(true);
    expect(allowed.has("*")).toBe(false);
    expect(allowed.size).toBe(2);
  });

  it("allows non-browser MCP clients without Origin header and never reflects arbitrary origins", () => {
    const allowed = parseAllowedOrigins("https://docs.example.com");

    const cliReq = new Request("https://mcp.example.com/mcp", {
      method: "POST",
    });
    const cliEval = evaluateCors(cliReq, allowed);
    expect(cliEval.allowed).toBe(true);
    expect(cliEval.headers["Access-Control-Allow-Origin"]).toBeUndefined();

    const evilReq = new Request("https://mcp.example.com/mcp", {
      method: "POST",
      headers: { Origin: "https://evil.example" },
    });
    const evilEval = evaluateCors(evilReq, allowed);
    expect(evilEval.allowed).toBe(false);
    expect(evilEval.headers["Access-Control-Allow-Origin"]).toBeUndefined();

    const okReq = new Request("https://mcp.example.com/mcp", {
      method: "POST",
      headers: { Origin: "https://docs.example.com" },
    });
    const okEval = evaluateCors(okReq, allowed);
    expect(okEval.allowed).toBe(true);
    expect(okEval.headers["Access-Control-Allow-Origin"]).toBe(
      "https://docs.example.com"
    );
  });
});

describe("Cloudflare Worker fetch handler routing", () => {
  it("serves /health and rejects unknown routes and disallowed origins", async () => {
    const worker = createCloudflareWorkerHandler();
    const fetchFn = worker.fetch;
    if (!fetchFn) {
      throw new Error("Expected worker.fetch to be defined");
    }

    const dummyCtx = {} as ExecutionContext;

    const healthRes = await fetchFn(
      new Request("https://mcp.example.com/health") as Parameters<
        typeof fetchFn
      >[0],
      {},
      dummyCtx
    );
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      status: string;
      mode: string;
    };
    expect(healthJson).toMatchObject({ status: "ok", mode: "stateless" });

    const notFoundRes = await fetchFn(
      new Request("https://mcp.example.com/other") as Parameters<
        typeof fetchFn
      >[0],
      {},
      dummyCtx
    );
    expect(notFoundRes.status).toBe(404);

    const blockedCorsRes = await fetchFn(
      new Request("https://mcp.example.com/mcp", {
        method: "OPTIONS",
        headers: { Origin: "https://evil.example" },
      }) as Parameters<typeof fetchFn>[0],
      { ALLOWED_ORIGINS: "https://docs.example.com" },
      dummyCtx
    );
    expect(blockedCorsRes.status).toBe(403);

    const allowedPreflightRes = await fetchFn(
      new Request("https://mcp.example.com/mcp", {
        method: "OPTIONS",
        headers: { Origin: "https://docs.example.com" },
      }) as Parameters<typeof fetchFn>[0],
      { ALLOWED_ORIGINS: "https://docs.example.com" },
      dummyCtx
    );
    expect(allowedPreflightRes.status).toBe(204);
    expect(
      allowedPreflightRes.headers.get("Access-Control-Allow-Origin")
    ).toBe("https://docs.example.com");
  });
});
