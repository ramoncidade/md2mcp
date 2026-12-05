import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_dev, type Unstable_DevWorker } from "wrangler";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_ENTRY = path.resolve(__dirname, "../src/index.ts");
const WRANGLER_CONFIG = path.resolve(__dirname, "../wrangler.jsonc");

describe("Cloudflare Worker E2E with real MCP Client (workerd)", () => {
  let worker: Unstable_DevWorker;
  let baseUrl: string;

  beforeAll(async () => {
    worker = await unstable_dev(WORKER_ENTRY, {
      config: WRANGLER_CONFIG,
      local: true,
      ip: "127.0.0.1",
      vars: {
        ALLOWED_ORIGINS: "https://docs.example.com",
      },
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
  });

  it("responds to /health inside real Cloudflare workerd runtime", async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      transport: string;
      mode: string;
    };
    expect(body).toMatchObject({
      status: "ok",
      transport: "streamable-http",
      mode: "stateless",
    });
  });

  it("connects a real MCP Client over Streamable HTTP, lists/reads Resources, and invokes Tool", async () => {
    const client = new Client({
      name: "md2mcp-e2e-client",
      version: "1.0.0",
    });
    const transport = new StreamableHTTPClientTransport(
      new URL(`${baseUrl}/mcp`)
    );

    await client.connect(transport);

    try {
      const serverVersion = client.getServerVersion();
      expect(serverVersion?.name).toBe("md2mcp-spike");

      const capabilities = client.getServerCapabilities();
      expect(capabilities?.resources).toBeDefined();
      expect(capabilities?.tools).toBeDefined();

      const resources = await client.listResources();
      expect(resources.resources.map((r) => r.uri)).toEqual([
        "md2mcp://docs/overview",
        "md2mcp://docs/guides/transport",
      ]);

      const readRes = await client.readResource({
        uri: "md2mcp://docs/overview",
      });
      const first = readRes.contents[0];
      expect(first?.mimeType).toBe("text/markdown");
      if (first && "text" in first) {
        expect(first.text).toContain("Markdown in Git remains the single source of truth.");
      } else {
        throw new Error("Expected text content in readResource response");
      }

      const tools = await client.listTools();
      expect(tools.tools.map((t) => t.name)).toEqual(["get_document"]);

      const toolResult = await client.callTool({
        name: "get_document",
        arguments: { id: "guides/transport" },
      });
      expect(toolResult.isError).not.toBe(true);
      expect(toolResult.structuredContent).toMatchObject({
        id: "guides/transport",
        uri: "md2mcp://docs/guides/transport",
      });

      const missingResult = await client.callTool({
        name: "get_document",
        arguments: { id: "nonexistent" },
      });
      expect(missingResult.isError).toBe(true);

      const traversalResult = await client.callTool({
        name: "get_document",
        arguments: { id: "../secret" },
      });
      expect(traversalResult.isError).toBe(true);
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
    expect(blockedCors.headers.get("access-control-allow-origin")).toBeNull();

    const allowedCors = await fetch(`${baseUrl}/mcp`, {
      method: "OPTIONS",
      headers: { Origin: "https://docs.example.com" },
    });
    expect(allowedCors.status).toBe(204);
    expect(allowedCors.headers.get("access-control-allow-origin")).toBe(
      "https://docs.example.com"
    );
  });
});
