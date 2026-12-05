import {
  createPortableMcpHttpHandler,
  createSpikeArtifactReader,
  type ArtifactReader,
  type PortableMcpHttpHandlerOptions,
} from "@md2mcp/mcp-core";
import { evaluateCors, parseAllowedOrigins, withHeaders } from "./cors.js";

export interface WorkerEnv {
  /**
   * Optional comma-separated list of browser origins permitted to call `/mcp`.
   * Non-browser MCP clients do not send an `Origin` header and remain allowed.
   */
  readonly ALLOWED_ORIGINS?: string;
}

export interface CloudflareWorkerAdapterOptions
  extends PortableMcpHttpHandlerOptions {
  readonly mcpPath?: string;
  readonly healthPath?: string;
}

const DEFAULT_MCP_PATH = "/mcp";
const DEFAULT_HEALTH_PATH = "/health";

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * Creates the Cloudflare Workers fetch handler delegating all MCP protocol
 * and domain logic to `@md2mcp/mcp-core`.
 */
export function createCloudflareWorkerHandler(
  reader: ArtifactReader = createSpikeArtifactReader(),
  options: CloudflareWorkerAdapterOptions = {}
): ExportedHandler<WorkerEnv> {
  const mcpPath = options.mcpPath ?? DEFAULT_MCP_PATH;
  const healthPath = options.healthPath ?? DEFAULT_HEALTH_PATH;
  const handleMcp = createPortableMcpHttpHandler(reader, options);

  return {
    async fetch(request, env): Promise<Response> {
      const url = new URL(request.url);

      if (url.pathname === healthPath) {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return jsonResponse({ error: "Method not allowed" }, 405);
        }
        return jsonResponse(
          {
            status: "ok",
            service: options.name ?? "md2mcp-spike",
            version: options.version ?? "0.1.0",
            transport: "streamable-http",
            mode: "stateless",
          },
          200
        );
      }

      if (url.pathname !== mcpPath) {
        return jsonResponse({ error: "Not found" }, 404);
      }

      const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
      const cors = evaluateCors(request, allowedOrigins);

      if (!cors.allowed) {
        return withHeaders(
          jsonResponse(
            {
              jsonrpc: "2.0",
              error: {
                code: -32000,
                message: "Origin not allowed",
              },
              id: null,
            },
            403
          ),
          cors.headers
        );
      }

      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            ...cors.headers,
            "Cache-Control": "no-store",
          },
        });
      }

      const response = await handleMcp(request);
      return withHeaders(response, cors.headers);
    },
  };
}

const defaultWorkerHandler = createCloudflareWorkerHandler();

export default defaultWorkerHandler;
