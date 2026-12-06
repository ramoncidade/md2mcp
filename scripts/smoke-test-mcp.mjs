#!/usr/bin/env node
/**
 * Post-deploy MCP smoke test using the official @modelcontextprotocol/sdk Client
 * over Streamable HTTP.
 *
 * Verifies:
 *   1. GET /health (status 200, optional --expected-build-hash match)
 *   2. MCP initialize & capabilities negotiation
 *   3. resources/list (catalog + at least 1 document)
 *   4. resources/read (catalog + first document)
 *   5. tools/list (all 4 required tools present)
 *   6. tools/call (list_documents, search_documents, get_document_metadata, get_document)
 *   7. GET /mcp -> 405 Method Not Allowed (stateless transport compliance)
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

function parseArgs(argv) {
  const opts = {
    url: "",
    expectedBuildHash: "",
    query: "documentation",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--url") opts.url = argv[++i];
    else if (arg === "--expected-build-hash") opts.expectedBuildHash = argv[++i];
    else if (arg === "--query") opts.query = argv[++i];
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!opts.url) {
    throw new Error("Missing required --url <mcp-endpoint-url>");
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const mcpUrl = new URL(opts.url);
  const healthUrl = new URL("/health", mcpUrl.origin);

  const startedAt = performance.now();

  // 1. Health endpoint check
  const healthRes = await fetch(healthUrl);
  if (!healthRes.ok) {
    throw new Error(`Health check failed with HTTP ${healthRes.status}`);
  }
  const healthBody = await healthRes.json();
  if (healthBody.status !== "ok") {
    throw new Error(`Unexpected health status: ${JSON.stringify(healthBody)}`);
  }
  if (
    opts.expectedBuildHash &&
    healthBody.buildHash !== opts.expectedBuildHash
  ) {
    throw new Error(
      `Build hash mismatch! Expected ${opts.expectedBuildHash}, got ${healthBody.buildHash}`
    );
  }

  // 2. Stateless GET /mcp -> 405 check
  const getRes = await fetch(mcpUrl, {
    method: "GET",
    headers: { Accept: "text/event-stream" },
  });
  if (getRes.status !== 405) {
    throw new Error(`Expected HTTP 405 on GET /mcp, got ${getRes.status}`);
  }

  // 3. Official MCP Client handshake & operations
  const client = new Client({
    name: "md2mcp-smoke-test",
    version: "1.0.0",
  });
  const transport = new StreamableHTTPClientTransport(mcpUrl);
  await client.connect(transport);

  try {
    const resources = await client.listResources();
    const catalog = resources.resources.find(
      (r) => r.uri === "md2mcp://catalog"
    );
    if (!catalog) {
      throw new Error("Catalog resource md2mcp://catalog not found");
    }
    const firstDoc = resources.resources.find(
      (r) => r.uri !== "md2mcp://catalog"
    );
    if (!firstDoc) {
      throw new Error("No published document resources found");
    }

    const catalogRead = await client.readResource({ uri: catalog.uri });
    if (!catalogRead.contents.length) {
      throw new Error("Empty catalog resource content");
    }

    const docRead = await client.readResource({ uri: firstDoc.uri });
    if (!docRead.contents.length) {
      throw new Error(`Empty document resource content for ${firstDoc.uri}`);
    }

    const tools = await client.listTools();
    const toolNames = new Set(tools.tools.map((t) => t.name));
    for (const required of [
      "list_documents",
      "get_document",
      "search_documents",
      "get_document_metadata",
    ]) {
      if (!toolNames.has(required)) {
        throw new Error(`Required MCP tool missing: ${required}`);
      }
    }

    const listResult = await client.callTool({
      name: "list_documents",
      arguments: { limit: 5, offset: 0 },
    });
    if (listResult.isError) {
      throw new Error("list_documents returned an error");
    }

    const searchResult = await client.callTool({
      name: "search_documents",
      arguments: { query: opts.query, limit: 5 },
    });
    if (searchResult.isError) {
      throw new Error("search_documents returned an error");
    }

    const metaResult = await client.callTool({
      name: "get_document_metadata",
      arguments: { uri: firstDoc.uri },
    });
    if (metaResult.isError) {
      throw new Error("get_document_metadata returned an error");
    }

    const getResult = await client.callTool({
      name: "get_document",
      arguments: { uri: firstDoc.uri },
    });
    if (getResult.isError) {
      throw new Error("get_document returned an error");
    }

    const elapsedMs = Math.round(performance.now() - startedAt);
    console.log(
      JSON.stringify(
        {
          ok: true,
          endpoint: mcpUrl.href,
          buildHash: healthBody.buildHash,
          resourcesCount: resources.resources.length,
          toolsCount: tools.tools.length,
          elapsedMs,
        },
        null,
        2
      )
    );
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error(`[md2mcp:smoke-test] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
