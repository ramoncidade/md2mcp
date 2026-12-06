# Portable Runtime Adapters Guide

`md2mcp` keeps all MCP protocol, validation, pagination, search, and Resource/Tool rules inside `@md2mcp/mcp-core` with **zero Cloudflare or `node:*` dependencies**.

Cloudflare Workers (`@md2mcp/cloudflare-worker`) is the first reference adapter. Because `@md2mcp/mcp-core` depends only on Web Standard `Request`/`Response` and the `ArtifactReader` port, adding another HTTP runtime requires zero changes to core MCP logic.

## Architectural Contract

Every runtime adapter implements only two thin responsibilities:

1. **Concrete `ArtifactReader`:** loads `manifest.json`, `index.json`, and manifest-allowlisted `docs/<id>.json` from the target runtime's local storage.
2. **HTTP Entrypoint:** mounts `/mcp` and `/health`, enforces restrictive CORS, and forwards Web Standard `Request` objects to `createPortableMcpHttpHandler(reader)`.

## Reference Implementation: Cloudflare Workers (`@md2mcp/cloudflare-worker`)

- Uses `CloudflareAssetsArtifactReader` backed by Cloudflare Workers Static Assets (`env.ASSETS`).
- Atomic versioning: Worker code and `artifacts/` are deployed together as one build.
- Zero external fetches during MCP requests; isolate-level memoization keeps query execution under the 10 ms CPU limit of Cloudflare Workers Free.

## How to Add a Node.js / Container Adapter (Future Target)

> Note: Not implemented in the MVP (Cloudflare is the sole tested production adapter in #6/#7). The recipe below documents the exact boundaries without modifying `@md2mcp/mcp-core`.

1. **Implement `FilesystemArtifactReader` (~70 LOC):**
   - Resolve a configured read-only `artifactsDir` at startup (`realpathSync`).
   - Load and validate `manifest.json` (`isArtifactManifest`) and `index.json` (`isLexicalIndex`) once at boot.
   - In `getDocumentById(id)`, validate against `manifest.documents` first and read only `path.resolve(artifactsDir, entry.contentPath)` after verifying containment inside `artifactsDir`.
2. **Mount the Web Standard handler (~60 LOC):**
   - Use `@hono/node-server` or Node's `node:http` ↔ Fetch `Request`/`Response` adapter on `POST /mcp` and `GET /health`.
   - Reuse the exact same restrictive CORS policy (`ALLOWED_ORIGINS` allowlist, never `*`).
3. **Containerize (~15 LOC `Dockerfile`):**
   - Copy built `artifacts/` (read-only) + Node.js adapter bundle into a `node:22-alpine` non-root container image.
   - Serve the static site (`dist/site/`) from any static host (Cloudflare Pages, GitHub Pages, Nginx, CDN) independently of the container host/domain.
