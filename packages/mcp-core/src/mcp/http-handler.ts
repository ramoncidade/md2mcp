import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { ArtifactReader } from "../ports/artifact-reader.js";
import { createSpikeMcpServer, type SpikeMcpServerOptions } from "./server.js";

export interface PortableMcpHttpHandlerOptions extends SpikeMcpServerOptions {
  /**
   * Maximum allowed request body size in bytes for JSON-RPC POST requests.
   * Defaults to 64 KiB, well above read-only MCP tool/resource queries.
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
        ...extraHeaders,
      },
    }
  );
}

/**
 * Creates a runtime-agnostic Web Standard HTTP handler (`Request -> Promise<Response>`)
 * implementing stateless MCP Streamable HTTP (`enableJsonResponse: true`).
 *
 * Compatible with Cloudflare Workers, Node.js (via Web Fetch adapter / Hono / Undici),
 * Deno, and Bun without changing any domain or tool logic.
 */
export function createPortableMcpHttpHandler(
  reader: ArtifactReader,
  options: PortableMcpHttpHandlerOptions = {}
): (request: Request) => Promise<Response> {
  const maxRequestBodySize =
    options.maxRequestBodySize ?? DEFAULT_MAX_REQUEST_BODY_SIZE;

  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") {
      // Per MCP Streamable HTTP spec, returning 405 on GET informs clients that
      // this stateless server does not offer server-initiated SSE streams.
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

    let server: Awaited<ReturnType<typeof createSpikeMcpServer>> | undefined;

    try {
      server = await createSpikeMcpServer(reader, options);
      await server.connect(transport);
      const response = await transport.handleRequest(request);

      const headers = new Headers(response.headers);
      if (!headers.has("Cache-Control")) {
        headers.set("Cache-Control", "no-store");
      }
      headers.set("X-Content-Type-Options", "nosniff");

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    } catch {
      return jsonRpcErrorResponse(500, -32603, "Internal server error");
    } finally {
      await transport.close().catch(() => {});
      await server?.close().catch(() => {});
    }
  };
}
