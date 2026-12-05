# md2mcp

Reusable platform for publishing Git-versioned Markdown documentation as:

1. A navigable static documentation site for humans.
2. Versioned static manifests, lexical search indices, and normalized document artifacts.
3. A portable, read-only remote Model Context Protocol (MCP) endpoint for AI agents.

Markdown in Git is the single source of truth — no database, proprietary storage, or traditional backend required.

## Architecture Boundaries

```mermaid
flowchart LR
  MD["Markdown in Git\n(Single Source of Truth)"] --> Build["Core / Build Pipeline\n(#3, #4)"]
  Build --> Artifacts["Static Artifacts\n(manifest, lexical index, docs)"]
  Artifacts --> Site["Static Site (#5)\nCloudflare Pages / Any Static Host"]
  Artifacts --> Reader["ArtifactReader Port"]
  Reader --> Core["@md2mcp/mcp-core\n(Web Standard MCP Runtime)"]
  Core --> Adapter["@md2mcp/cloudflare-worker\n(First Hosting Adapter)"]
  Adapter --> Client["MCP Clients\n(Codex, Claude, Cursor, SDK)"]
```

## Current Workspace Packages

- [`packages/mcp-core`](packages/mcp-core): Portable, read-only MCP application and Web Standard Streamable HTTP handler (`@modelcontextprotocol/sdk`). Contains zero Cloudflare or `node:*` runtime dependencies.
- [`packages/cloudflare-worker`](packages/cloudflare-worker): Thin Cloudflare Workers adapter handling routing (`/mcp`, `/health`), restrictive CORS, and Worker lifecycle.

## Documentation & ADRs

- [ADR-0001: MCP Transport, Runtime Portability, and StaticMCP Interoperability](docs/adr/0001-mcp-transport-and-staticmcp-interoperability.md)
- [MCP Streamable HTTP Transport & Client Compatibility](docs/mcp-transport-protocol.md)

## Quick Start (Issue #2 Transport Spike)

Requires Node.js `>= 22.0.0`.

```bash
npm install
npm run build
npm run typecheck

# Portable core unit tests (no Cloudflare runtime dependency)
npm run test:core

# Cloudflare Worker adapter unit tests + live workerd MCP Client E2E tests
npm run test:worker

# Run the local Cloudflare Worker spike endpoint
npm run dev:worker
```

## Backlog Roadmap

Tracked in [Epic #1](https://github.com/ramoncidade/md2mcp/issues/1):

- `#2` — Validate MCP transport and StaticMCP interoperability (in review)
- `#3` — Define configuration and Markdown ingestion contract
- `#4` — Implement deterministic Markdown build and static artifact index
- `#5` — Generate static documentation website from the same manifest
- `#6` — Implement portable read-only MCP runtime with Cloudflare Workers adapter
- `#7` — Automate portable static and MCP deployment with Cloudflare as first target
- `#8` — Integrate `md2mcp` with ArchView as first production-like pilot
