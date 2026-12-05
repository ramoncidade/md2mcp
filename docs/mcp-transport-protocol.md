# MCP Streamable HTTP Transport & Client Compatibility

This document records the HTTP contract, headers, error semantics, session lifecycle, and MCP client compatibility validated in Issue #2 (`@md2mcp/mcp-core` + `@md2mcp/cloudflare-worker`).

## 1. Endpoint & Lifecycle

- **Endpoint path:** `/mcp`
- **Health check path:** `GET /health`
- **Protocol version:** MCP `2025-11-25` (negotiable back to `2025-03-26` via `@modelcontextprotocol/sdk@1.32.2`)
- **Transport mode:** Stateless Streamable HTTP (`sessionIdGenerator: undefined`, `enableJsonResponse: true`)

```mermaid
sequenceDiagram
  participant C as MCP Client
  participant W as Cloudflare Worker (/mcp)
  participant M as Portable MCP Core

  C->>W: POST /mcp (initialize)
  W->>M: Request (stateless transport + McpServer)
  M-->>W: 200 OK (application/json, negotiated protocolVersion & capabilities)
  W-->>C: 200 OK (no Mcp-Session-Id)

  C->>W: POST /mcp (notifications/initialized)
  W->>M: Request
  M-->>W: 202 Accepted
  W-->>C: 202 Accepted

  opt Client probes server-initiated SSE stream
    C->>W: GET /mcp (Accept: text/event-stream)
    W->>M: Request
    M-->>W: 405 Method Not Allowed (Allow: POST)
    W-->>C: 405 Method Not Allowed (client continues without SSE)
  end

  C->>W: POST /mcp (resources/list, resources/read, tools/list, tools/call)
  W->>M: Request (reads via ArtifactReader port)
  M-->>W: 200 OK (application/json)
  W-->>C: 200 OK
```

## 2. HTTP Methods & Status Codes

| Method | Path | Status | Meaning |
| --- | --- | --- | --- |
| `POST` | `/mcp` | `200 OK` | JSON-RPC 2.0 response (`application/json`) for requests (`initialize`, `resources/*`, `tools/*`). |
| `POST` | `/mcp` | `202 Accepted` | Accepted JSON-RPC 2.0 notification (e.g., `notifications/initialized`). |
| `POST` | `/mcp` | `400 Bad Request` | Malformed JSON (`-32700`), invalid JSON-RPC payload (`-32600`), or unsupported `MCP-Protocol-Version`. |
| `POST` | `/mcp` | `406 Not Acceptable` | Missing `Accept` header listing both `application/json` and `text/event-stream`. |
| `POST` | `/mcp` | `413 Payload Too Large` | Request body exceeds configured `maxRequestBodySize` (default `65536` bytes / 64 KiB). |
| `POST` | `/mcp` | `415 Unsupported Media Type` | `Content-Type` is not `application/json`. |
| `GET` | `/mcp` | `405 Method Not Allowed` | Stateless server does not offer server-initiated SSE streams (`Allow: POST`). |
| `DELETE` | `/mcp` | `405 Method Not Allowed` | Stateless server maintains no server-side sessions (`Allow: POST`). |
| `OPTIONS` | `/mcp` | `204 No Content` / `403 Forbidden` | CORS preflight allowed only for configured `ALLOWED_ORIGINS`. |
| `GET` | `/health` | `200 OK` | Minimal liveness metadata (`status`, `service`, `version`, `transport`, `mode`). |
| Any | Other | `404 Not Found` | Unknown route. |

## 3. Headers & Security Controls

### Required Request Headers (`POST /mcp`)

- `Content-Type: application/json`
- `Accept: application/json, text/event-stream`
- `MCP-Protocol-Version`: sent automatically by compliant clients after `initialize` (e.g., `2025-11-25` or `2025-03-26`).

### Response Headers

- `Content-Type: application/json` (for JSON-RPC responses and errors)
- `Cache-Control: no-store` (default on JSON-RPC POST responses; Issue #6 will add ETag / versioned cache semantics where applicable)
- `X-Content-Type-Options: nosniff`
- `Vary: Origin`
- No `Mcp-Session-Id` header is emitted in stateless mode.

### Restrictive CORS Policy

- **Non-browser MCP clients** (Codex CLI, Claude Code, desktop agents, SDK clients) do not send an `Origin` header and are allowed without `Access-Control-Allow-Origin`.
- **Browser clients** send an `Origin` header:
  - Only exact origins listed in `ALLOWED_ORIGINS` (comma-separated) receive `Access-Control-Allow-Origin: <origin>`.
  - Wildcards (`*`) are ignored/rejected in configuration.
  - Arbitrary or unlisted origins are rejected with `403 Forbidden` and never reflected.

### Error Sanitization & Logging

- Application errors (unknown document ID, invalid ID format / path traversal) return structured MCP tool errors (`isError: true`) or JSON-RPC errors without stack traces or internal file paths.
- Unexpected infrastructure/reader errors return a generic `500` JSON-RPC error (`code: -32603`, `message: "Internal server error"`).
- Document contents are never logged by default.

## 4. MCP Client Compatibility Matrix

| Client | Transport Support | Configuration Pattern | Validation Status |
| --- | --- | --- | --- |
| **`@modelcontextprotocol/sdk` (`Client` + `StreamableHTTPClientTransport`)** | Native Streamable HTTP (`2025-11-25`), handles `GET -> 405` cleanly. | `new StreamableHTTPClientTransport(new URL("https://<host>/mcp"))` | Verified end-to-end against live `workerd` in automated E2E tests. |
| **OpenAI Codex CLI** | Native remote Streamable HTTP via `url`. | `codex mcp add md2mcp --url https://<host>/mcp` or `[mcp_servers.md2mcp]` with `url = "https://<host>/mcp"` in `~/.codex/config.toml`. | Protocol-verified (stateless Streamable HTTP POST + `405` on `GET`). Live smoke test scheduled with deployed pilot in #7/#8. |
| **Claude Code / Cursor / MCP Inspector** | Native remote Streamable HTTP (`type: "http"` / `url`). | Remote HTTP server entry pointing to `https://<host>/mcp`. | Protocol-verified against MCP `2025-03-26`–`2025-11-25` Streamable HTTP spec. |

## 5. Local Verification Commands

```bash
# Build and strict typecheck
npm run build
npm run typecheck

# Run portable core tests (zero Cloudflare dependency)
npm run test:core

# Run Cloudflare Worker adapter unit tests + live workerd MCP Client E2E tests
npm run test:worker

# Start local Cloudflare Worker dev server
npm run dev:worker
```
