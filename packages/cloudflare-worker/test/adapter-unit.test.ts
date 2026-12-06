import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  ArtifactStoreError,
  createFixtureArtifactReader,
} from "@md2mcp/mcp-core";
import {
  CloudflareAssetsArtifactReader,
  createCloudflareWorkerHandler,
  evaluateCors,
  parseAllowedOrigins,
  type AssetsFetcher,
} from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_CORE_SRC_DIR = path.resolve(__dirname, "../../mcp-core/src");
const CORE_ARTIFACTS_SRC_DIR = path.resolve(
  __dirname,
  "../../core/src/artifacts"
);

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
  it("keeps @md2mcp/mcp-core and @md2mcp/core/artifacts free of Cloudflare and Node-specific imports", () => {
    const files = [
      ...collectTsFiles(MCP_CORE_SRC_DIR),
      ...collectTsFiles(CORE_ARTIFACTS_SRC_DIR),
    ];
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

describe("CloudflareAssetsArtifactReader", () => {
  it("loads manifest, index, and allowlisted docs from ASSETS binding with memoization and zero path traversal fetches", async () => {
    const fixture = createFixtureArtifactReader();
    const manifest = await fixture.getManifest();
    const index = await fixture.getLexicalIndex();
    const overview = await fixture.getDocumentById("overview");

    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === "/manifest.json") {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (url.pathname === "/index.json") {
        return new Response(JSON.stringify(index), { status: 200 });
      }
      if (url.pathname === "/docs/overview.json") {
        return new Response(JSON.stringify(overview), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const reader = new CloudflareAssetsArtifactReader({
      fetch: fetchSpy,
    } as AssetsFetcher);

    // Repeated manifest/index reads use isolate cache
    expect((await reader.getManifest()).buildHash).toBe(manifest.buildHash);
    expect((await reader.getManifest()).buildHash).toBe(manifest.buildHash);
    expect((await reader.getLexicalIndex()).totalDocuments).toBe(2);
    expect((await reader.getLexicalIndex()).totalDocuments).toBe(2);

    // Valid allowlisted doc fetched once then memoized
    expect((await reader.getDocumentById("overview"))?.id).toBe("overview");
    expect((await reader.getDocumentByUri("md2mcp://docs/overview"))?.id).toBe(
      "overview"
    );
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    // Path traversal or unknown id NEVER invokes ASSETS.fetch
    expect(await reader.getDocumentById("../secret")).toBeNull();
    expect(await reader.getDocumentById("nonexistent")).toBeNull();
    expect(await reader.getDocumentByUri("https://evil.example/x")).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("throws ArtifactStoreError on missing or corrupted manifest/index", async () => {
    const missingAssets: AssetsFetcher = {
      async fetch() {
        return new Response("Not found", { status: 404 });
      },
    };
    const missingReader = new CloudflareAssetsArtifactReader(missingAssets);
    await expect(missingReader.getManifest()).rejects.toBeInstanceOf(
      ArtifactStoreError
    );

    const corruptAssets: AssetsFetcher = {
      async fetch() {
        return new Response("{corrupt-json", { status: 200 });
      },
    };
    const corruptReader = new CloudflareAssetsArtifactReader(corruptAssets);
    await expect(corruptReader.getManifest()).rejects.toBeInstanceOf(
      ArtifactStoreError
    );
  });
});

describe("Cloudflare Worker CORS policy and routing", () => {
  it("parses valid allowlist origins and rejects wildcards or arbitrary origins", () => {
    const allowed = parseAllowedOrigins(
      "https://docs.example.com, *, invalid-url, http://localhost:4321/path"
    );
    expect(allowed.has("https://docs.example.com")).toBe(true);
    expect(allowed.has("http://localhost:4321")).toBe(true);
    expect(allowed.has("*")).toBe(false);

    const evilEval = evaluateCors(
      new Request("https://mcp.example.com/mcp", {
        method: "POST",
        headers: { Origin: "https://evil.example" },
      }),
      allowed
    );
    expect(evilEval.allowed).toBe(false);
  });

  it("serves /health with ETag/304 and enforces 404/403/204 boundaries", async () => {
    const worker = createCloudflareWorkerHandler();
    const fetchFn = worker.fetch!;
    const dummyCtx = {} as ExecutionContext;

    const healthRes = await fetchFn(
      new Request("https://mcp.example.com/health") as Parameters<typeof fetchFn>[0],
      {},
      dummyCtx
    );
    expect(healthRes.status).toBe(200);
    const etag = healthRes.headers.get("etag");
    expect(etag).toBeTruthy();

    const notModifiedRes = await fetchFn(
      new Request("https://mcp.example.com/health", {
        headers: { "If-None-Match": etag! },
      }) as Parameters<typeof fetchFn>[0],
      {},
      dummyCtx
    );
    expect(notModifiedRes.status).toBe(304);

    const notFoundRes = await fetchFn(
      new Request("https://mcp.example.com/other") as Parameters<typeof fetchFn>[0],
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
  });
});
