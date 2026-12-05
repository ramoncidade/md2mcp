const ALLOWED_METHODS = "POST, OPTIONS";
const ALLOWED_HEADERS =
  "Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id";
const EXPOSED_HEADERS = "MCP-Protocol-Version, Mcp-Session-Id";
const PREFLIGHT_MAX_AGE_SECONDS = "600";

export interface CorsEvaluation {
  readonly allowed: boolean;
  readonly headers: Record<string, string>;
}

/**
 * Parses a comma-separated list of allowed origins from configuration.
 * Wildcards ("*") are intentionally rejected to enforce restrictive CORS.
 */
export function parseAllowedOrigins(raw: string | undefined): ReadonlySet<string> {
  const allowed = new Set<string>();
  if (!raw) {
    return allowed;
  }

  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === "*") {
      continue;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        allowed.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origins in configuration.
    }
  }

  return allowed;
}

/**
 * Evaluates CORS for an incoming request.
 *
 * - Non-browser MCP clients (Codex, CLI, server-to-server) omit `Origin`:
 *   allowed without emitting `Access-Control-Allow-Origin`.
 * - Browser requests include `Origin`: only explicitly allowlisted origins are
 *   accepted, and `Access-Control-Allow-Origin` is set only for exact matches.
 * - Arbitrary origins are never reflected.
 */
export function evaluateCors(
  request: Request,
  allowedOrigins: ReadonlySet<string>
): CorsEvaluation {
  const origin = request.headers.get("Origin");
  if (!origin) {
    return {
      allowed: true,
      headers: { Vary: "Origin" },
    };
  }

  if (!allowedOrigins.has(origin)) {
    return {
      allowed: false,
      headers: { Vary: "Origin" },
    };
  }

  return {
    allowed: true,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": ALLOWED_METHODS,
      "Access-Control-Allow-Headers": ALLOWED_HEADERS,
      "Access-Control-Expose-Headers": EXPOSED_HEADERS,
      "Access-Control-Max-Age": PREFLIGHT_MAX_AGE_SECONDS,
      Vary: "Origin",
    },
  };
}

export function withHeaders(
  response: Response,
  extraHeaders: Record<string, string>
): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(extraHeaders)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
