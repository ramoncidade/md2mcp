import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  ArtifactStoreError,
  type ArtifactReader,
} from "../ports/artifact-reader.js";
import { createMcpDocsServer, type McpDocsServerOptions } from "./server.js";

export interface PortableMcpHttpHandlerOptions extends McpDocsServerOptions {
  /**
   * Maximum allowed request body size in bytes for JSON-RPC POST requests.
   * Defaults to 64 KiB.
   */
  readonly maxRequestBodySize?: number;
}

const DEFAULT_MAX_REQUEST_BODY_SIZE = 64 * 1024;

function jsonRpcErrorResponse(
  status: number,
  code: number,
  message: string,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code, message },
      id: null,
    }),
    {
      status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        ...extraHeaders,
      },
    }
  );
}

/**
 * Creates a runtime-agnostic Web Standard HTTP handler (`Request -> Promise<Response>`)
 * implementing stateless MCP Streamable HTTP (`enableJsonResponse: true`) with
 * versioned ETag headers and controlled error sanitization.
 */
export function createPortableMcpHttpHandler(
  reader: ArtifactReader,
  options: PortableMcpHttpHandlerOptions = {}
): (request: Request) => Promise<Response> {
  const maxRequestBodySize =
    options.maxRequestBodySize ?? DEFAULT_MAX_REQUEST_BODY_SIZE;

  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") {
      return jsonRpcErrorResponse(
        405,
        -32000,
        "Method not allowed. This stateless MCP endpoint supports POST requests only.",
        { Allow: "POST" }
      );
    }

    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
      maxRequestBodySize,
    });

    let server:
      | Awaited<ReturnType<typeof createMcpDocsServer>>["server"]
      | undefined;

    try {
      const created = await createMcpDocsServer(reader, options);
      server = created.server;
      const buildHash = created.manifest.buildHash;

      await server.connect(transport);
      const response = await transport.handleRequest(request);

      const headers = new Headers(response.headers);
      if (!headers.has("Cache-Control")) {
        headers.set("Cache-Control", "no-store");
      }
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("ETag", `"md2mcp-${buildHash.slice(0, 16)}"`);
      headers.set("X-Md2Mcp-Build-Hash", buildHash);

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    } catch (err) {
      if (err instanceof ArtifactStoreError) {
        return jsonRpcErrorResponse(
          503,
          -32002,
          "Documentation artifacts are currently unavailable or invalid."
        );
      }
      return jsonRpcErrorResponse(500, -32603, "Internal server error");
    } finally {
      await transport.close().catch(() => {});
      await server?.close().catch(() => {});
    }
  };
}
