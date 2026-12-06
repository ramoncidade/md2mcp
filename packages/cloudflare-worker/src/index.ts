import {
  createFixtureArtifactReader,
  createPortableMcpHttpHandler,
  type ArtifactReader,
  type PortableMcpHttpHandlerOptions,
} from "@md2mcp/mcp-core";
import {
  CloudflareAssetsArtifactReader,
  type AssetsFetcher,
} from "./assets-reader.js";
import { evaluateCors, parseAllowedOrigins, withHeaders } from "./cors.js";

export interface WorkerEnv {
  /**
   * Optional Cloudflare Workers Static Assets binding serving pre-built
   * `manifest.json`, `index.json`, and `docs/<id>.json` atomically with this Worker.
   */
  readonly ASSETS?: AssetsFetcher;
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

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

/**
 * Creates the Cloudflare Workers fetch handler delegating all MCP protocol
 * and domain logic to `@md2mcp/mcp-core`.
 */
export function createCloudflareWorkerHandler(
  explicitReader?: ArtifactReader,
  options: CloudflareWorkerAdapterOptions = {}
): ExportedHandler<WorkerEnv> {
  const mcpPath = options.mcpPath ?? DEFAULT_MCP_PATH;
  const healthPath = options.healthPath ?? DEFAULT_HEALTH_PATH;
  const assetsReaders = new WeakMap<AssetsFetcher, CloudflareAssetsArtifactReader>();
  const fallbackReader = createFixtureArtifactReader();

  const resolveReader = (env: WorkerEnv): ArtifactReader => {
    if (explicitReader) {
      return explicitReader;
    }
    if (env.ASSETS) {
      let cached = assetsReaders.get(env.ASSETS);
      if (!cached) {
        cached = new CloudflareAssetsArtifactReader(env.ASSETS);
        assetsReaders.set(env.ASSETS, cached);
      }
      return cached;
    }
    return fallbackReader;
  };

  return {
    async fetch(request, env): Promise<Response> {
      const url = new URL(request.url);
      const reader = resolveReader(env);

      if (url.pathname === healthPath) {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return jsonResponse({ error: "Method not allowed" }, 405);
        }
        try {
          const manifest = await reader.getManifest();
          const etag = `"md2mcp-health-${manifest.buildHash.slice(0, 16)}"`;
          if (request.headers.get("If-None-Match") === etag) {
            return new Response(null, {
              status: 304,
              headers: {
                ETag: etag,
                "Cache-Control": "public, max-age=60",
              },
            });
          }
          return jsonResponse(
            {
              status: "ok",
              service: options.name ?? manifest.mcp.serverName,
              version: options.version ?? manifest.project.version,
              buildHash: manifest.buildHash,
              documents: manifest.stats.totalDocuments,
              transport: "streamable-http",
              mode: "stateless",
            },
            200,
            {
              ETag: etag,
              "Cache-Control": "public, max-age=60",
            }
          );
        } catch {
          return jsonResponse(
            {
              status: "degraded",
              error: "Documentation artifacts unavailable",
            },
            503
          );
        }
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

      const handleMcp = createPortableMcpHttpHandler(reader, options);
      const response = await handleMcp(request);
      return withHeaders(response, cors.headers);
    },
  };
}

export {
  CloudflareAssetsArtifactReader,
  type AssetsFetcher,
} from "./assets-reader.js";
export { evaluateCors, parseAllowedOrigins } from "./cors.js";

const defaultWorkerHandler = createCloudflareWorkerHandler();

export default defaultWorkerHandler;
