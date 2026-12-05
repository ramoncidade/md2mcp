# ADR-0001: MCP Transport, Runtime Portability, and StaticMCP Interoperability

- **Status:** Proposed (Issue #2 validation complete; awaiting PR review)
- **Date:** 2026-12-04
- **Epic:** [#1](https://github.com/ramoncidade/md2mcp/issues/1)
- **Task:** [#2](https://github.com/ramoncidade/md2mcp/issues/2)

## Context

`md2mcp` publishes Git-versioned Markdown documentation as:

1. A static documentation website for humans.
2. Versioned static artifacts (manifest, lexical search index, normalized documents).
3. A read-only remote Model Context Protocol (MCP) endpoint for AI agents.

Before locking down the configuration contract (#3) and deterministic build artifact schema (#4), we must validate the remote MCP transport, verify real client interoperability on Cloudflare Workers, evaluate StaticMCP interoperability, and establish explicit runtime portability boundaries so Cloudflare remains the first adapter rather than an architectural dependency.

## Decisions

### 1. MCP Specification Version and Remote Transport

- **Adopted MCP protocol version:** `2025-11-25` (`LATEST_PROTOCOL_VERSION` in `@modelcontextprotocol/sdk@1.32.2`), with built-in SDK version negotiation supporting `2025-06-18`, `2025-03-26` (`DEFAULT_NEGOTIATED_PROTOCOL_VERSION`), `2024-11-05`, and `2024-10-07`.
- **Adopted remote transport:** **MCP Streamable HTTP** over a single endpoint (`/mcp`) in **stateless mode** (`sessionIdGenerator: undefined`, `enableJsonResponse: true`).
- **HTTP method semantics:**
  - `POST /mcp`: handles JSON-RPC 2.0 requests (`initialize`, `resources/list`, `resources/read`, `tools/list`, `tools/call`) returning direct `application/json` responses, and notifications (`notifications/initialized`) returning `202 Accepted`.
  - `GET /mcp`: returns `405 Method Not Allowed` with `Allow: POST`. Per the MCP Streamable HTTP specification, `405` cleanly informs clients that the server does not offer server-initiated SSE streams, preventing idle long-lived streams on serverless edge workers.
  - `DELETE /mcp`: returns `405 Method Not Allowed` with `Allow: POST` (no server-side session state exists).
  - `OPTIONS /mcp`: handled by the runtime adapter's restrictive CORS policy.
- **No session store:** Stateless operation eliminates sticky routing, KV/Durable Object session costs, and session expiration edge cases while remaining fully compatible with standard Streamable HTTP clients.

### 2. SDK and Implementation Strategy

- **SDK:** Official TypeScript SDK `@modelcontextprotocol/sdk` (`1.32.2`) using:
  - `McpServer` (`registerResource`, `registerTool`)
  - `WebStandardStreamableHTTPServerTransport` (pure Fetch API `Request` / `Response` / `ReadableStream`)
  - `zod` (`^4.6.7`) for strict input validation
  - `@cfworker/json-schema` (`^4.1.8`) as the Workers-safe JSON Schema peer dependency (no `eval` / `new Function`)
- **Per-request instantiation:** Because stateless `WebStandardStreamableHTTPServerTransport` instances must not be reused across requests (to prevent JSON-RPC message ID collisions), the portable HTTP handler instantiates a fresh `McpServer` and transport per `POST` request and closes both in `finally`.
- **Three explicit architectural boundaries:**

```mermaid
flowchart LR
  Client["MCP Client\n(Codex / Claude / Cursor / SDK)"] -->|POST /mcp\nStreamable HTTP| Adapter["Runtime Adapter\n(@md2mcp/cloudflare-worker)"]
  Adapter -->|Web Standard\nRequest / Response| Core["Portable MCP Core\n(@md2mcp/mcp-core)"]
  Core -->|ArtifactReader Port| Reader["Concrete Artifact Reader\n(Assets / InMemory / FS)"]
```

| Layer | Package / Responsibility | Platform Dependencies |
| --- | --- | --- |
| **MCP Protocol Contract** | Streamable HTTP JSON-RPC 2.0, `md2mcp://docs/<id>` Resources, read-only Tools (`list_documents`, `get_document`, `search_documents`, `get_document_metadata`). | None (protocol standard). |
| **Core / Portable MCP Runtime** | `@md2mcp/mcp-core`: `McpServer` wiring, input validation, allowlist enforcement, `ArtifactReader` port, `createPortableMcpHttpHandler(reader)`. | **Zero Cloudflare APIs, zero `node:*` imports.** Uses Web Standard `Request`, `Response`, `Headers`, and `@modelcontextprotocol/sdk`. |
| **Hosting Runtime Adapter** | `@md2mcp/cloudflare-worker` (first adapter): routing (`/mcp`, `/health`), restrictive CORS, `WorkerEnv`, and concrete `ArtifactReader` binding. | Cloudflare Workers (`ExportedHandler`, `wrangler.jsonc`, and in #6 `ASSETS` binding / `caches.default`). |

### 3. High-Level Internal Artifact Direction (Finalized in #3 and #4)

`md2mcp` owns its internal build artifact format so that **one build output feeds both the static website and the MCP endpoint**:

- `manifest.json`: versioned (`formatVersion`, `buildVersion`) catalog of published documents with stable `id`, `uri` (`md2mcp://docs/<id>`), sanitized metadata, SHA-256 content hashes, and validated internal links.
- `index.json`: pre-built lexical inverted index (normalized terms + postings/weights) consumed client-side by the static site and in-memory by the MCP `search_documents` tool.
- `docs/<id>.json` (or normalized content files): pre-normalized Markdown content and metadata ready to serve without touching the original repository filesystem or re-parsing Markdown at runtime.

Runtime security invariant: every Resource URI and Tool document ID is validated strictly against the manifest allowlist; arbitrary paths, symlinks, and external URLs are never dereferenced.

### 4. StaticMCP Evaluation and Interoperability Strategy

We evaluated the [StaticMCP](https://staticmcp.com) pattern (`mcp.json` manifest, static `/resources/` and `/tools/` JSON files, and `StaticMCP/sse_bridge`):

| Criterion | StaticMCP + Bridge | md2mcp Native Portable Runtime |
| --- | --- | --- |
| **Hosting model** | Pure static files + external or self-hosted SSE bridge (`StaticMCP/sse_bridge`). | Static site + thin stateless Streamable HTTP endpoint (Cloudflare Worker or any HTTP runtime). |
| **Dynamic lexical search (`search_documents`)** | Not natively possible with static precomputed `/tools/` responses for arbitrary user queries and pagination. | Full lexical search over static `index.json`, with query validation, pagination, and payload limits. |
| **MCP transport** | Relies on a bridge translating static GETs into SSE/MCP; introduces an extra hop or third-party bridge dependency. | Direct official `@modelcontextprotocol/sdk` Streamable HTTP (`2025-11-25`) at `/mcp`. |
| **Contract stability** | Early/draft community convention; subject to external breaking changes. | Versioned internal manifest owned by `md2mcp` and shared with the static site. |
| **Security & CORS** | Public third-party bridge (`bridge.staticmcp.com`) introduces external trust and availability dependency. | Zero third-party runtime bridge; restrictive CORS and manifest allowlist enforced directly by the runtime. |
| **Static-only fallback** | Strong for static resource-only catalogs on hosts without compute (e.g., GitHub Pages only). | Supported via an optional static exporter if needed later. |

**Decision:**

- **Do NOT adopt StaticMCP as md2mcp's internal artifact contract or depend on any public StaticMCP bridge.**
- **Do NOT couple core build/runtime schemas to a draft external protocol.**
- **Interoperability path (optional future exporter):** Because md2mcp builds clean versioned static artifacts, a thin build-time exporter adapter can emit StaticMCP-compatible `mcp.json` and `/resources/*.json` alongside md2mcp's native artifacts for pure resource-only interoperability. Dynamic tools (`search_documents`, paginated `list_documents`, metadata filtering) remain md2mcp-native capabilities served by the portable MCP runtime.

### 5. Cloudflare Hosting Strategy and Real Free Tier Limits

- **First target hosting:**
  - **Static documentation site:** Cloudflare Pages (standalone static bundle from `dist/site/`, independently deployable to GitHub Pages, Netlify, or any static host).
  - **Remote MCP endpoint:** Cloudflare Workers (`@md2mcp/cloudflare-worker`).
- **Atomic versioning and zero external fetches (addressing #1, #6, #7):**
  - Instead of having the Worker make public internet `fetch()` calls to a separate Pages URL at request time (which violates the *"no external fetches during requests"* requirement in #6 and risks manifest/content skew between separate deployments), the recommended Cloudflare architecture for #6/#7 is to deploy the Worker together with the build's static MCP artifacts using **Cloudflare Workers Static Assets (`ASSETS` binding)** via a `CloudflareAssetsArtifactReader`.
  - This guarantees: (1) atomic versioning between Worker code, manifest, index, and document artifacts; (2) zero external network calls during MCP requests; and (3) complete independence between the human-facing static site domain/provider and the MCP endpoint domain.
- **Documented Cloudflare Free Tier Limits (no SLA or unlimited usage assumed):**
  - **Cloudflare Workers Free:**
    - **Requests:** 100,000 requests/day account-wide (resets 00:00 UTC).
    - **CPU time:** **10 ms CPU time per invocation** (active compute, excluding I/O wait). This is the primary technical constraint for #4 and #6: the lexical index must stay compact and parsed artifacts should be memoized within isolate memory to remain well under 10 ms CPU per query.
    - **Memory:** 128 MB per isolate.
    - **Subrequests:** 50 subrequests per invocation (0 external subrequests when using local `ASSETS` binding + isolate cache).
    - **Bundle size:** Keep Worker JS bundle lean. Measured spike bundle via `wrangler deploy --dry-run`: **878.68 KiB uncompressed / 167.94 KiB gzipped** (including `@modelcontextprotocol/sdk`, `zod`, `@cfworker/json-schema`, and `@md2mcp/mcp-core`), well within Cloudflare Workers Free tier limits.
  - **Cloudflare Pages Free:**
    - **Static asset bandwidth:** Unlimited (does not consume Workers request quota).
    - **Files per site:** 20,000 files max; 25 MiB max per file.
    - **Builds:** 500 builds/month (1 concurrent build, 20-minute timeout).
  - **Availability / Cost disclaimer:** Free plans provide no commercial SLA and may throttle or reject requests once daily quotas are exceeded.

### 6. Objective Effort Estimate for Alternative HTTP Runtimes (Node.js / Container / Deno / Bun)

Because `@md2mcp/mcp-core` exports `createPortableMcpHttpHandler(reader)` using only Web Standard `Request` and `Response`:

- **Cloudflare-specific surface isolated to `@md2mcp/cloudflare-worker`:**
  - `ExportedHandler<WorkerEnv>` entrypoint (`packages/cloudflare-worker/src/index.ts`)
  - `wrangler.jsonc` configuration and `compatibility_flags: ["nodejs_compat"]` (only needed for SDK/Wrangler compatibility; `@md2mcp/mcp-core` itself imports no `node:*` APIs)
  - Future `CloudflareAssetsArtifactReader` (`env.ASSETS`) in Issue #6
- **Porting to Node.js 22+ / Container:**
  - Implement `FilesystemArtifactReader` (~60–80 LOC using `node:fs/promises` reading only manifest-allowlisted files from a configured artifact directory).
  - Implement thin Node HTTP adapter (~60–100 LOC using `@hono/node-server` or `node:http` ↔ Web `Request`/`Response` bridge + the same CORS/health middleware).
  - Add a minimal `Dockerfile` (~15 LOC).
  - **Estimated engineering effort:** **2 to 4 hours (< 0.5 day)**, with **0 lines changed** in `@md2mcp/mcp-core`.
- **Porting to Deno or Bun:**
  - `Deno.serve` / `Bun.serve` already accept Web Standard `(Request) => Promise<Response>` directly (~30–50 LOC + `FilesystemArtifactReader`).
  - **Estimated engineering effort:** **1 to 2 hours**.

## Validation Evidence (Issue #2 Spike)

The spike implemented in this repository validates all decisions above without any paid services or backend infrastructure:

1. **Portable core tests (`packages/mcp-core/test/mcp-core.test.ts`):**
   - Verified `ArtifactReader` ID/URI allowlist and path-traversal rejection.
   - Verified `McpServer` initialize, capability negotiation, `resources/list`, `resources/read`, `tools/list`, and `tools/call` (`get_document`) with the official MCP `Client` over `InMemoryTransport`.
   - Verified `createPortableMcpHttpHandler` over Web Standard `Request`/`Response` for `POST`, `405` on `GET`/`DELETE`, `406` on missing `Accept`, `415` on invalid `Content-Type`, `413` on oversized payload, `400` on invalid JSON, and sanitized `500` on reader failures.
2. **Portability boundary & CORS tests (`packages/cloudflare-worker/test/adapter-unit.test.ts`):**
   - Automated check verifying `@md2mcp/mcp-core/src` contains zero Cloudflare, Wrangler, Miniflare, `workerd`, or `node:*` imports.
   - Verified restrictive CORS allowlist (never reflecting arbitrary origins or `*`, while allowing non-browser MCP clients without `Origin`).
3. **Real Cloudflare Worker (`workerd`) E2E tests (`packages/cloudflare-worker/test/worker-e2e.test.ts`):**
   - Executed the actual Worker inside Cloudflare's `workerd` runtime via Wrangler (`unstable_dev`).
   - Connected a real official MCP `Client` with `StreamableHTTPClientTransport` over HTTP to `/mcp`.
   - Validated protocol negotiation, `listResources`, `readResource`, `listTools`, `callTool` (valid ID, unknown ID, path traversal), `GET /mcp -> 405`, `/health -> 200`, and CORS enforcement.
   - Observed warm local `workerd` request latencies of **7–10 ms** for `resources/read`, `tools/list`, and `tools/call`.
4. **Bundle size dry-run (`wrangler deploy --dry-run`):**
   - Total upload: **878.68 KiB uncompressed / 167.94 KiB gzipped**.

## Consequences

- **Positive:**
  - Clear, tested separation between MCP domain logic, artifact reading port, and Cloudflare Workers adapter.
  - Zero external bridge dependency and full support for lexical search and pagination in #6.
  - Stateless design fits naturally inside Cloudflare Workers Free tier and scales effortlessly to containers or other edge runtimes.
- **Trade-offs / Risks:**
  - Server-initiated push notifications (resource subscriptions over long-lived `GET` SSE) are intentionally unsupported in MVP; acceptable because documentation is immutable per build/deploy.
  - 10 ms CPU time limit on Cloudflare Workers Free requires careful lexical index sizing and isolate-level caching in Issues #4 and #6.
