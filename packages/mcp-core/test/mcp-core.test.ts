import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it } from "vitest";
import {
  createPortableMcpHttpHandler,
  createSpikeArtifactReader,
  createSpikeMcpServer,
  InMemoryArtifactReader,
  isValidDocumentId,
  isValidDocumentUri,
  type ArtifactReader,
} from "../src/index.js";

const MCP_HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
};

describe("ArtifactReader validation", () => {
  it("accepts valid stable document ids and URIs", () => {
    expect(isValidDocumentId("overview")).toBe(true);
    expect(isValidDocumentId("guides/transport")).toBe(true);
    expect(isValidDocumentId("adr_0001-mcp")).toBe(true);
    expect(isValidDocumentUri("md2mcp://docs/overview")).toBe(true);
    expect(isValidDocumentUri("md2mcp://docs/guides/transport")).toBe(true);
  });

  it("rejects path traversal, arbitrary schemes, and malformed ids", () => {
    expect(isValidDocumentId("../secret")).toBe(false);
    expect(isValidDocumentId("guides/../secret")).toBe(false);
    expect(isValidDocumentId("guides\\secret")).toBe(false);
    expect(isValidDocumentId("guides//secret")).toBe(false);
    expect(isValidDocumentId("")).toBe(false);
    expect(isValidDocumentId("a".repeat(129))).toBe(false);
    expect(isValidDocumentUri("https://example.com/overview")).toBe(false);
    expect(isValidDocumentUri("file:///etc/passwd")).toBe(false);
    expect(isValidDocumentUri("md2mcp://docs/../secret")).toBe(false);
  });

  it("rejects duplicate ids when initializing InMemoryArtifactReader", () => {
    const doc = {
      id: "dup",
      uri: "md2mcp://docs/dup",
      title: "Dup",
      description: "Duplicate doc",
      mimeType: "text/markdown" as const,
      version: "1.0.0",
      sha256: "abc",
      content: "# Dup",
    };

    expect(() => new InMemoryArtifactReader("1.0.0", [doc, doc])).toThrow(
      /Duplicate document id/
    );
  });
});

describe("Portable MCP server (runtime-agnostic)", () => {
  it("supports initialize, resource listing/reading, and tool invocation via MCP Client", async () => {
    const reader = createSpikeArtifactReader();
    const server = await createSpikeMcpServer(reader);
    const client = new Client({ name: "test-client", version: "1.0.0" });

    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const capabilities = client.getServerCapabilities();
      expect(capabilities?.resources).toBeDefined();
      expect(capabilities?.tools).toBeDefined();

      const resourcesResult = await client.listResources();
      expect(resourcesResult.resources).toHaveLength(2);
      expect(resourcesResult.resources.map((r) => r.uri)).toEqual([
        "md2mcp://docs/overview",
        "md2mcp://docs/guides/transport",
      ]);

      const readResult = await client.readResource({
        uri: "md2mcp://docs/overview",
      });
      expect(readResult.contents).toHaveLength(1);
      const firstContent = readResult.contents[0];
      expect(firstContent).toBeDefined();
      expect(firstContent?.mimeType).toBe("text/markdown");
      if (firstContent && "text" in firstContent) {
        expect(firstContent.text).toContain("# md2mcp Overview");
      } else {
        throw new Error("Expected text resource content");
      }

      await expect(
        client.readResource({ uri: "md2mcp://docs/unknown" })
      ).rejects.toThrow();

      const toolsResult = await client.listTools();
      expect(toolsResult.tools.map((t) => t.name)).toContain("get_document");
      const getDocTool = toolsResult.tools.find(
        (t) => t.name === "get_document"
      );
      expect(getDocTool?.annotations?.readOnlyHint).toBe(true);

      const toolResponse = await client.callTool({
        name: "get_document",
        arguments: { id: "guides/transport" },
      });
      expect(toolResponse.isError).not.toBe(true);
      expect(toolResponse.structuredContent).toMatchObject({
        id: "guides/transport",
        uri: "md2mcp://docs/guides/transport",
        mimeType: "text/markdown",
      });

      const missingResponse = await client.callTool({
        name: "get_document",
        arguments: { id: "does-not-exist" },
      });
      expect(missingResponse.isError).toBe(true);

      const traversalResponse = await client.callTool({
        name: "get_document",
        arguments: { id: "../etc/passwd" },
      });
      expect(traversalResponse.isError).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe("Portable Web Standard HTTP handler", () => {
  it("handles stateless Streamable HTTP JSON-RPC lifecycle without Cloudflare APIs", async () => {
    const handler = createPortableMcpHttpHandler(createSpikeArtifactReader());

    const initResponse = await handler(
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
            clientInfo: { name: "http-test-client", version: "1.0.0" },
          },
        }),
      })
    );

    expect(initResponse.status).toBe(200);
    expect(initResponse.headers.get("content-type")).toContain(
      "application/json"
    );
    expect(initResponse.headers.get("mcp-session-id")).toBeNull();
    expect(initResponse.headers.get("x-content-type-options")).toBe("nosniff");

    const initJson = (await initResponse.json()) as {
      result: { protocolVersion: string; serverInfo: { name: string } };
    };
    expect(initJson.result.protocolVersion).toBe(LATEST_PROTOCOL_VERSION);
    expect(initJson.result.serverInfo.name).toBe("md2mcp-spike");

    const listResponse = await handler(
      new Request("https://example.test/mcp", {
        method: "POST",
        headers: {
          ...MCP_HEADERS,
          "MCP-Protocol-Version": LATEST_PROTOCOL_VERSION,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "resources/list",
          params: {},
        }),
      })
    );

    expect(listResponse.status).toBe(200);
    const listJson = (await listResponse.json()) as {
      result: { resources: Array<{ uri: string }> };
    };
    expect(listJson.result.resources).toHaveLength(2);
  });

  it("enforces HTTP method, media type, accept, and body size boundaries", async () => {
    const handler = createPortableMcpHttpHandler(createSpikeArtifactReader(), {
      maxRequestBodySize: 256,
    });

    const getRes = await handler(
      new Request("https://example.test/mcp", {
        method: "GET",
        headers: { Accept: "text/event-stream" },
      })
    );
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get("allow")).toBe("POST");

    const deleteRes = await handler(
      new Request("https://example.test/mcp", { method: "DELETE" })
    );
    expect(deleteRes.status).toBe(405);

    const badAcceptRes = await handler(
      new Request("https://example.test/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: "{}",
      })
    );
    expect(badAcceptRes.status).toBe(406);

    const badContentTypeRes = await handler(
      new Request("https://example.test/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "text/plain",
          Accept: "application/json, text/event-stream",
        },
        body: "{}",
      })
    );
    expect(badContentTypeRes.status).toBe(415);

    const oversizedRes = await handler(
      new Request("https://example.test/mcp", {
        method: "POST",
        headers: MCP_HEADERS,
        body: JSON.stringify({ padding: "x".repeat(512) }),
      })
    );
    expect(oversizedRes.status).toBe(413);

    const badJsonRes = await handler(
      new Request("https://example.test/mcp", {
        method: "POST",
        headers: MCP_HEADERS,
        body: "{not-valid-json",
      })
    );
    expect(badJsonRes.status).toBe(400);
  });

  it("returns sanitized 500 error when ArtifactReader fails unexpectedly", async () => {
    const failingReader: ArtifactReader = {
      async getManifest() {
        throw new Error("Sensitive internal path /secret/manifest.json");
      },
      async getDocumentByUri() {
        return null;
      },
      async getDocumentById() {
        return null;
      },
    };

    const handler = createPortableMcpHttpHandler(failingReader);
    const res = await handler(
      new Request("https://example.test/mcp", {
        method: "POST",
        headers: MCP_HEADERS,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "resources/list",
          params: {},
        }),
      })
    );

    expect(res.status).toBe(500);
    const bodyText = await res.text();
    expect(bodyText).not.toContain("/secret/manifest.json");
    expect(bodyText).toContain("Internal server error");
  });
});
