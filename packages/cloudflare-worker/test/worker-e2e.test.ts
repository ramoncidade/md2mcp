import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";

const execFileAsync = promisify(execFile);
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildArtifacts } from "@md2mcp/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_dev, type Unstable_DevWorker } from "wrangler";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_ENTRY = path.resolve(__dirname, "../src/index.ts");
const WRANGLER_CONFIG = path.resolve(__dirname, "../wrangler.jsonc");
const MINIMAL_FIXTURE = path.resolve(__dirname, "../../../fixtures/minimal-docs");

describe("Cloudflare Worker E2E with real ASSETS binding and MCP Client (workerd)", () => {
  let worker: Unstable_DevWorker;
  let baseUrl: string;
  let tempWorkspace: string;
  let expectedBuildHash: string;

  beforeAll(async () => {
    tempWorkspace = mkdtempSync(path.join(os.tmpdir(), "md2mcp-worker-e2e-"));
    mkdirSync(path.join(tempWorkspace, "docs/assets"), { recursive: true });
    mkdirSync(path.join(tempWorkspace, "docs/internal"), { recursive: true });

    for (const rel of [
      "md2mcp.yml",
      "README.md",
      "docs/architecture.md",
      "docs/setup.md",
      "docs/internal/secret-notes.md",
      "docs/assets/diagram.svg",
    ]) {
      writeFileSync(
        path.join(tempWorkspace, rel),
        readFileSync(path.join(MINIMAL_FIXTURE, rel))
      );
    }

    const built = buildArtifacts({ workspaceRoot: tempWorkspace });
    if (!built.ok || !built.artifactsDir || !built.manifest) {
      throw new Error("Failed to build fixture artifacts for Worker E2E");
    }
    expectedBuildHash = built.manifest.buildHash;

    // Temporary wrangler config binding the built artifacts atomically to env.ASSETS
    const tempWranglerConfig = path.join(tempWorkspace, "wrangler.e2e.jsonc");
    const baseCfg = JSON.parse(readFileSync(WRANGLER_CONFIG, "utf8")) as Record<
      string,
      unknown
    >;
    writeFileSync(
      tempWranglerConfig,
      JSON.stringify(
        {
          ...baseCfg,
          main: WORKER_ENTRY,
          assets: {
            directory: built.artifactsDir,
            binding: "ASSETS",
          },
          vars: {
            ALLOWED_ORIGINS: "https://docs.example.com",
          },
        },
        null,
        2
      ),
      "utf8"
    );

    worker = await unstable_dev(WORKER_ENTRY, {
      config: tempWranglerConfig,
      local: true,
      ip: "127.0.0.1",
      experimental: {
        disableExperimentalWarning: true,
        disableDevRegistry: true,
      },
    });
    baseUrl = `http://${worker.address}:${worker.port}`;
  }, 60_000);

  afterAll(async () => {
    if (worker) {
      await worker.stop();
    }
    if (tempWorkspace) {
      rmSync(tempWorkspace, { recursive: true, force: true });
    }
  });

  it("serves /health backed by atomic ASSETS manifest buildHash", async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      buildHash: string;
      documents: number;
    };
    expect(body).toMatchObject({
      status: "ok",
      buildHash: expectedBuildHash,
      documents: 3,
    });
  });

  it("connects a real MCP Client and validates catalog, document Resources, and all 4 Tools over workerd", async () => {
    const client = new Client({
      name: "md2mcp-e2e-client",
      version: "1.0.0",
    });
    const transport = new StreamableHTTPClientTransport(
      new URL(`${baseUrl}/mcp`)
    );

    await client.connect(transport);

    try {
      const resources = await client.listResources();
      const uris = resources.resources.map((r) => r.uri);
      expect(uris).toEqual([
        "md2mcp://catalog",
        "md2mcp://docs/home",
        "md2mcp://docs/docs/architecture",
        "md2mcp://docs/docs/setup",
      ]);

      const readHome = await client.readResource({
        uri: "md2mcp://docs/home",
      });
      const first = readHome.contents[0];
      expect(first?.mimeType).toBe("text/markdown");
      if (first && "text" in first) {
        expect(first.text).toContain("# Minimal Docs Home");
      }

      const tools = await client.listTools();
      expect(tools.tools.map((t) => t.name)).toEqual([
        "list_documents",
        "get_document",
        "search_documents",
        "get_document_metadata",
      ]);

      const listRes = await client.callTool({
        name: "list_documents",
        arguments: { limit: 2, offset: 0 },
      });
      expect(listRes.structuredContent).toMatchObject({
        buildHash: expectedBuildHash,
        total: 3,
        hasMore: true,
      });

      const searchRes = await client.callTool({
        name: "search_documents",
        arguments: { query: "architecture mcp" },
      });
      expect(searchRes.isError).not.toBe(true);
      expect(searchRes.structuredContent).toMatchObject({
        buildHash: expectedBuildHash,
      });

      const getRes = await client.callTool({
        name: "get_document",
        arguments: { id: "docs/architecture" },
      });
      expect(getRes.isError).not.toBe(true);
      expect(getRes.structuredContent).toMatchObject({
        id: "docs/architecture",
        category: "architecture",
      });

      const metaRes = await client.callTool({
        name: "get_document_metadata",
        arguments: { id: "home" },
      });
      expect(metaRes.isError).not.toBe(true);
      expect(metaRes.structuredContent).toMatchObject({
        id: "home",
        uri: "md2mcp://docs/home",
      });

      // Security checks over real HTTP
      const traversalRes = await client.callTool({
        name: "get_document",
        arguments: { id: "../secret" },
      });
      expect(traversalRes.isError).toBe(true);
    } finally {
      await client.close();
    }
  });

  it("enforces stateless HTTP 405 on GET /mcp and restrictive CORS on /mcp", async () => {
    const getRes = await fetch(`${baseUrl}/mcp`, {
      method: "GET",
      headers: { Accept: "text/event-stream" },
    });
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get("allow")).toBe("POST");

    const blockedCors = await fetch(`${baseUrl}/mcp`, {
      method: "OPTIONS",
      headers: { Origin: "https://untrusted.example" },
    });
    expect(blockedCors.status).toBe(403);

    const allowedCors = await fetch(`${baseUrl}/mcp`, {
      method: "OPTIONS",
      headers: { Origin: "https://docs.example.com" },
    });
    expect(allowedCors.status).toBe(204);
    expect(allowedCors.headers.get("access-control-allow-origin")).toBe(
      "https://docs.example.com"
    );
  });

  it("passes the post-deploy scripts/smoke-test-mcp.mjs against live workerd", async () => {
    const smokeScript = path.resolve(
      __dirname,
      "../../../scripts/smoke-test-mcp.mjs"
    );
    const { stdout: output } = await execFileAsync(
      process.execPath,
      [
        smokeScript,
        "--url",
        `${baseUrl}/mcp`,
        "--expected-build-hash",
        expectedBuildHash,
        "--query",
        "architecture",
      ],
      { encoding: "utf8" }
    );
    const parsed = JSON.parse(output) as {
      ok: boolean;
      buildHash: string;
      resourcesCount: number;
      toolsCount: number;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.buildHash).toBe(expectedBuildHash);
    expect(parsed.resourcesCount).toBe(4);
    expect(parsed.toolsCount).toBe(4);
  });
});
