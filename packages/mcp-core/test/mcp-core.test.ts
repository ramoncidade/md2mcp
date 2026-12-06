import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildArtifacts } from "@md2mcp/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it } from "vitest";
import {
  ArtifactStoreError,
  CATALOG_RESOURCE_URI,
  createFixtureArtifactReader,
  createMcpDocsServer,
  createPortableMcpHttpHandler,
  InMemoryArtifactReader,
  isValidDocumentId,
  isValidDocumentUri,
  type ArtifactReader,
} from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MINIMAL_FIXTURE = path.resolve(__dirname, "../../../fixtures/minimal-docs");

const MCP_HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
};

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("ArtifactReader validation", () => {
  it("accepts valid stable document ids and URIs", () => {
    expect(isValidDocumentId("overview")).toBe(true);
    expect(isValidDocumentId("guides/transport")).toBe(true);
    expect(isValidDocumentUri("md2mcp://docs/overview")).toBe(true);
    expect(isValidDocumentUri("md2mcp://docs/guides/transport")).toBe(true);
  });

  it("rejects path traversal, arbitrary schemes, and malformed ids", () => {
    expect(isValidDocumentId("../secret")).toBe(false);
    expect(isValidDocumentId("guides/../secret")).toBe(false);
    expect(isValidDocumentId("guides\\secret")).toBe(false);
    expect(isValidDocumentId("guides//secret")).toBe(false);
    expect(isValidDocumentId("")).toBe(false);
    expect(isValidDocumentUri("https://example.com/overview")).toBe(false);
    expect(isValidDocumentUri("file:///etc/passwd")).toBe(false);
    expect(isValidDocumentUri("md2mcp://docs/../secret")).toBe(false);
  });
});

describe("Portable MCP server (runtime-agnostic Resources and 4 Tools)", () => {
  it("serves catalog and document Resources plus all 4 read-only Tools end-to-end", async () => {
    const reader = createFixtureArtifactReader();
    const { server } = await createMcpDocsServer(reader);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      // Resources: catalog + 2 documents
      const resources = await client.listResources();
      expect(resources.resources.map((r) => r.uri)).toEqual([
        CATALOG_RESOURCE_URI,
        "md2mcp://docs/overview",
        "md2mcp://docs/guides/transport",
      ]);

      const catalogRead = await client.readResource({
        uri: CATALOG_RESOURCE_URI,
      });
      const catalogItem = catalogRead.contents[0];
      expect(catalogItem?.mimeType).toBe("application/json");
      if (catalogItem && "text" in catalogItem) {
        const parsed = JSON.parse(catalogItem.text) as {
          documents: Array<{ id: string }>;
        };
        expect(parsed.documents).toHaveLength(2);
      }

      const docRead = await client.readResource({
        uri: "md2mcp://docs/overview",
      });
      const docItem = docRead.contents[0];
      expect(docItem?.mimeType).toBe("text/markdown");
      if (docItem && "text" in docItem) {
        expect(docItem.text).toContain("# md2mcp Overview");
      }

      await expect(
        client.readResource({ uri: "md2mcp://docs/unknown" })
      ).rejects.toThrow();

      // Tools list
      const tools = await client.listTools();
      expect(tools.tools.map((t) => t.name)).toEqual([
        "list_documents",
        "get_document",
        "search_documents",
        "get_document_metadata",
      ]);
      for (const tool of tools.tools) {
        expect(tool.annotations?.readOnlyHint).toBe(true);
      }

      // 1. list_documents with pagination & filter
      const listPage1 = await client.callTool({
        name: "list_documents",
        arguments: { limit: 1, offset: 0 },
      });
      expect(listPage1.structuredContent).toMatchObject({
        total: 2,
        limit: 1,
        offset: 0,
        hasMore: true,
      });

      const listFiltered = await client.callTool({
        name: "list_documents",
        arguments: { category: "guides", tag: "transport" },
      });
      expect(listFiltered.structuredContent).toMatchObject({
        total: 1,
      });

      // 2. get_document by id, by uri, truncation, missing, and path traversal
      const getById = await client.callTool({
        name: "get_document",
        arguments: { id: "guides/transport" },
      });
      expect(getById.isError).not.toBe(true);
      expect(getById.structuredContent).toMatchObject({
        id: "guides/transport",
        truncated: false,
      });

      const getByUri = await client.callTool({
        name: "get_document",
        arguments: { uri: "md2mcp://docs/overview", maxChars: 256 },
      });
      expect(getByUri.isError).not.toBe(true);
      expect(getByUri.structuredContent).toMatchObject({
        id: "overview",
        truncated: true,
      });

      const missingRes = await client.callTool({
        name: "get_document",
        arguments: { id: "does-not-exist" },
      });
      expect(missingRes.isError).toBe(true);

      const traversalRes = await client.callTool({
        name: "get_document",
        arguments: { id: "../etc/passwd" },
      });
      expect(traversalRes.isError).toBe(true);

      const evilUriRes = await client.callTool({
        name: "get_document",
        arguments: { uri: "https://evil.example/doc" },
      });
      expect(evilUriRes.isError).toBe(true);

      // 3. search_documents lexical search + excessive query rejection
      const searchRes = await client.callTool({
        name: "search_documents",
        arguments: { query: "stateless streamable http", limit: 5 },
      });
      expect(searchRes.isError).not.toBe(true);
      expect(searchRes.structuredContent).toMatchObject({
        total: 1,
      });

      const excessiveQuery = await client.callTool({
        name: "search_documents",
        arguments: { query: "a".repeat(250) },
      });
      expect(excessiveQuery.isError).toBe(true);

      // 4. get_document_metadata
      const metaRes = await client.callTool({
        name: "get_document_metadata",
        arguments: { id: "overview" },
      });
      expect(metaRes.isError).not.toBe(true);
      expect(metaRes.structuredContent).toMatchObject({
        id: "overview",
        uri: "md2mcp://docs/overview",
        category: "overview",
      });
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("maintains consistency with real build artifacts and meets Cloudflare CPU latency budget", async () => {
    const workspace = mkdtempSync(path.join(os.tmpdir(), "md2mcp-consistency-"));
    tempDirs.push(workspace);
    mkdirSync(path.join(workspace, "docs/assets"), { recursive: true });
    mkdirSync(path.join(workspace, "docs/internal"), { recursive: true });

    for (const rel of [
      "md2mcp.yml",
      "README.md",
      "docs/architecture.md",
      "docs/setup.md",
      "docs/internal/secret-notes.md",
      "docs/assets/diagram.svg",
    ]) {
      writeFileSync(
        path.join(workspace, rel),
        readFileSync(path.join(MINIMAL_FIXTURE, rel))
      );
    }

    const built = buildArtifacts({ workspaceRoot: workspace });
    expect(built.ok).toBe(true);

    const reader = new InMemoryArtifactReader(
      built.manifest!,
      built.lexicalIndex!,
      built.documents
    );
    const { server } = await createMcpDocsServer(reader);
    const client = new Client({ name: "consistency-client", version: "1.0.0" });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const resources = await client.listResources();
      const uris = resources.resources.map((r) => r.uri);
      expect(uris).toContain("md2mcp://docs/home");
      expect(uris).toContain("md2mcp://docs/docs/architecture");
      expect(uris).not.toContain("md2mcp://docs/docs/internal/secret-notes");

      // Load test: 50 consecutive lexical searches verifying low average CPU latency
      const start = performance.now();
      for (let i = 0; i < 50; i += 1) {
        const res = await client.callTool({
          name: "search_documents",
          arguments: { query: "architecture mcp" },
        });
        expect(res.isError).not.toBe(true);
      }
      const avgMs = (performance.now() - start) / 50;
      expect(avgMs).toBeLessThan(10);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe("Portable Web Standard HTTP handler", () => {
  it("emits ETag and X-Md2Mcp-Build-Hash headers and handles HTTP/artifact errors cleanly", async () => {
    const handler = createPortableMcpHttpHandler(createFixtureArtifactReader(), {
      maxRequestBodySize: 512,
    });

    const initRes = await handler(
      new Request("https://example.test/mcp", {
        method: "POST",
        headers: MCP_HEADERS,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: LATEST_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: { name: "http-test", version: "1.0.0" },
          },
        }),
      })
    );
    expect(initRes.status).toBe(200);
    expect(initRes.headers.get("etag")).toMatch(/^"md2mcp-[a-f0-9]{16}"$/);
    expect(initRes.headers.get("x-md2mcp-build-hash")).toHaveLength(64);

    // 405 on GET, 413 on oversized body
    expect(
      (await handler(new Request("https://example.test/mcp", { method: "GET" })))
        .status
    ).toBe(405);
    expect(
      (
        await handler(
          new Request("https://example.test/mcp", {
            method: "POST",
            headers: MCP_HEADERS,
            body: JSON.stringify({ pad: "x".repeat(1024) }),
          })
        )
      ).status
    ).toBe(413);

    // Missing/corrupt manifest returns controlled 503 without leaking internal paths
    const brokenReader: ArtifactReader = {
      async getManifest() {
        throw new ArtifactStoreError("MANIFEST_CORRUPT", "/internal/secret/manifest.json");
      },
      async getLexicalIndex() {
        throw new ArtifactStoreError("INDEX_CORRUPT", "corrupt");
      },
      async getDocumentById() {
        return null;
      },
      async getDocumentByUri() {
        return null;
      },
    };

    const brokenHandler = createPortableMcpHttpHandler(brokenReader);
    const brokenRes = await brokenHandler(
      new Request("https://example.test/mcp", {
        method: "POST",
        headers: MCP_HEADERS,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      })
    );
    expect(brokenRes.status).toBe(503);
    const text = await brokenRes.text();
    expect(text).not.toContain("/internal/secret");
  });
});
