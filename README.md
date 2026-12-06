# md2mcp

**Turn any Git Markdown repository into a static documentation website and a portable, read-only remote MCP endpoint — with zero database, zero proprietary storage, and Markdown in Git as the single source of truth.**

## Problem Solved & Value Proposition

Engineering teams maintain valuable technical knowledge (architecture guides, ADRs, schemas, runbooks) in Git Markdown, yet:

- Humans need a fast, searchable, accessible documentation website.
- AI coding agents (Codex, Claude Code, Cursor, MCP SDK clients) need structured, reliable discovery (`list_documents`, `search_documents`, `get_document_metadata`, `get_document`) and canonical MCP Resources (`md2mcp://docs/<id>`).

`md2mcp` compiles Markdown **once at build time** into a single deterministic artifact bundle (`manifest.json`, static lexical `index.json`, normalized `docs/<id>.json`, and validated assets) that feeds **both** the static site and the remote MCP server.

## Architecture

```mermaid
flowchart LR
  Git["Markdown in Git\n(Single Source of Truth)"] --> Build["@md2mcp/core + @md2mcp/cli\nvalidate & deterministic build"]
  Build --> Artifacts["Static Artifacts (v1.0.0)\nmanifest.json · index.json · docs/*.json · assets/*"]
  Artifacts --> SiteGen["@md2mcp/site\nStatic HTML/CSS/JS + Offline Search"]
  SiteGen --> Pages["Static Hosting\n(Cloudflare Pages / GitHub Pages / Any CDN)"]
  Artifacts --> Reader["ArtifactReader Port\n(CloudflareAssets / InMemory / Future FS)"]
  Reader --> McpCore["@md2mcp/mcp-core\nPortable Read-Only MCP + Streamable HTTP"]
  McpCore --> Worker["@md2mcp/cloudflare-worker\nFirst Hosting Adapter"]
  Worker --> Clients["MCP Clients\n(Codex · Claude Code · Cursor · Official SDK)"]
```

### Package Boundaries

| Package | Responsibility | Runtime Dependencies |
| --- | --- | --- |
| [`@md2mcp/core`](https://github.com/ramoncidade/md2mcp/tree/main/packages/core) | Config loader & JSON Schema validation, safe YAML frontmatter, security containment, deterministic build, lexical index (`@md2mcp/core/artifacts` has zero `node:*` imports). | `yaml`, `markdown-it`, `zod`, `@cfworker/json-schema` |
| [`@md2mcp/cli`](https://github.com/ramoncidade/md2mcp/tree/main/packages/cli) | Explicit `md2mcp validate` and `md2mcp build` commands. | `@md2mcp/core`, `@md2mcp/site` |
| [`@md2mcp/site`](https://github.com/ramoncidade/md2mcp/tree/main/packages/site) | Zero-backend static documentation site generator consuming strictly built artifacts. | `@md2mcp/core`, `markdown-it` |
| [`@md2mcp/mcp-core`](https://github.com/ramoncidade/md2mcp/tree/main/packages/mcp-core) | Portable read-only MCP Resources (`md2mcp://catalog`, `md2mcp://docs/<id>`) and 4 Tools over Web Standard Streamable HTTP. **Zero Cloudflare or `node:*` imports.** | `@modelcontextprotocol/sdk`, `@md2mcp/core`, `zod`, `@cfworker/json-schema` |
| [`@md2mcp/cloudflare-worker`](https://github.com/ramoncidade/md2mcp/tree/main/packages/cloudflare-worker) | First hosting adapter: Cloudflare Workers `ExportedHandler`, `CloudflareAssetsArtifactReader` (`env.ASSETS`), restrictive CORS, `/health` ETag. | `@md2mcp/mcp-core`, `@md2mcp/core` |

## Quick Start (Local Execution)

Requires **Node.js `>= 22.0.0`**.

```bash
# 1. Install, compile, and strict typecheck
npm ci
npm run build
npm run typecheck

# 2. Run all unit, security, determinism, site, and live Cloudflare workerd E2E tests
npm test

# 3. Validate and build documentation artifacts + static site
node packages/cli/dist/bin.js validate --root .
node packages/cli/dist/bin.js build --root .

# 4. Dry-run atomic Cloudflare Worker bundle
npm run deploy:dry-run

# 5. Start the local Cloudflare Worker MCP endpoint (http://127.0.0.1:8787/mcp)
npm run dev:worker

# 6. Run the official MCP Client smoke test against a running endpoint
node scripts/smoke-test-mcp.mjs --url http://127.0.0.1:8787/mcp
```

## Connecting an MCP Client

### OpenAI Codex CLI

```bash
codex mcp add my-docs --url https://<your-mcp-host>/mcp
```

Or in `~/.codex/config.toml`:

```toml
[mcp_servers.my_docs]
url = "https://<your-mcp-host>/mcp"
```

### Official TypeScript MCP SDK

```ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const client = new Client({ name: "my-agent", version: "1.0.0" });
await client.connect(
  new StreamableHTTPClientTransport(new URL("https://<your-mcp-host>/mcp"))
);

const docs = await client.callTool({
  name: "search_documents",
  arguments: { query: "architecture", limit: 5 },
});
```

### Available MCP Capabilities (Read-Only)

- **Resources:** `md2mcp://catalog` (JSON manifest summary) and `md2mcp://docs/<id>` (`text/markdown` per published document).
- **Tools:**
  - `list_documents` — paginated catalog listing with `category`, `tag`, `lang` filters.
  - `get_document` — retrieve normalized Markdown by `id` or `uri` with `maxChars` payload guard.
  - `search_documents` — deterministic BM25-weighted lexical search over static `index.json`.
  - `get_document_metadata` — headings outline, internal links, assets, and SHA-256 hash without full body payload.

## Adding Another Markdown Repository

1. Add a declarative `md2mcp.yml` at the root of your repository (validated by `schemas/md2mcp.config.schema.json`). See [Configuration & Ingestion Contract](docs/configuration-and-ingestion.md) and [`fixtures/minimal-docs/md2mcp.yml`](fixtures/minimal-docs/md2mcp.yml).
2. Add a GitHub Actions workflow calling `.github/workflows/reusable-publish-cloudflare.yml` (with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` stored strictly in GitHub Secrets).
3. No files need to be copied or duplicated — Markdown stays in your Git repository.

## Documentation & ADRs

- [ADR-0001: MCP Transport, Runtime Portability, and StaticMCP Interoperability](docs/adr/0001-mcp-transport-and-staticmcp-interoperability.md)
- [ADR-0002: Declarative Configuration Format and Markdown Ingestion Contract](docs/adr/0002-configuration-and-ingestion-contract.md)
- [Configuration & Markdown Ingestion Contract](docs/configuration-and-ingestion.md)
- [Static Artifact Format Specification (v1.0.0)](docs/artifact-format.md)
- [MCP Streamable HTTP Transport & Client Compatibility](docs/mcp-transport-protocol.md)
- [Portable Runtime Adapters Guide](docs/runtime-adapters.md)
- [Deployment, Operations, Rollback, and Free-Tier Limits](docs/deployment-and-operations.md)
- [Adopting md2mcp in Another Markdown Repository](docs/adoption-guide.md)
- [ArchView Pilot Integration Report (Issue #8)](docs/pilots/archview-pilot-report.md)
- [Security Policy](SECURITY.md)

## Quotas, Costs, and Security

- `md2mcp` requires no paid services for small/medium technical documentation sites on Cloudflare Free plans, **subject to real platform quotas** (Workers Free: 100,000 requests/day, 10 ms active CPU/invocation, 128 MB RAM; Pages Free: 20,000 files, 25 MiB/file, 500 builds/month) and **no availability SLA**. See [Deployment & Free-Tier Limits](docs/deployment-and-operations.md).
- Security invariants (path traversal rejection, symlink containment, non-executable config/frontmatter, HTML escaping, manifest allowlisting, restrictive CORS, zero runtime secrets) are enforced by automated tests and documented in [SECURITY.md](SECURITY.md).

## License

[MIT](https://github.com/ramoncidade/md2mcp/blob/main/LICENSE)
