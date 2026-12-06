# Deployment, Operations, Rollback, and Free-Tier Limits

`md2mcp` separates **provider-agnostic static artifact generation** (`md2mcp build`) from **provider-specific deployment adapters**. Cloudflare Pages + Cloudflare Workers is the first reference deployment target.

## 1. End-to-End Publication Flow

```mermaid
sequenceDiagram
  participant Git as Consumer Git Repo
  participant CI as GitHub Actions CI
  participant CLI as md2mcp CLI
  participant Pages as Static Host (Cloudflare Pages)
  participant Worker as Cloudflare Worker + ASSETS
  participant Smoke as MCP Smoke Test

  Git->>CI: Pull Request or Push to main
  CI->>CLI: md2mcp validate && md2mcp build
  CLI-->>CI: dist/md2mcp/artifacts + dist/md2mcp/site + buildHash
  CI->>Worker: wrangler deploy (Worker + artifacts/ bound atomically via ASSETS)
  CI->>Pages: wrangler pages deploy dist/md2mcp/site (independent domain)
  CI->>Smoke: smoke-test-mcp.mjs --expected-build-hash <buildHash>
  Smoke->>Worker: /health + initialize + resources/* + tools/*
  Smoke-->>CI: Verified (0 errors)
```

## 2. Atomic Versioning & Cache Strategy

- **No cross-build manifest/content skew:** `scripts/deploy-cloudflare.mjs` deploys `@md2mcp/cloudflare-worker` together with `dist/md2mcp/artifacts/` bound via **Cloudflare Workers Static Assets (`ASSETS`)**. Every deployment is an atomic immutable snapshot of Worker code + `manifest.json` + `index.json` + `docs/*.json`.
- **Independent static site hosting:** `dist/md2mcp/site/` is deployed independently (Cloudflare Pages, GitHub Pages, or any static host) on its own domain/subdomain. Site and MCP endpoint never assume the same origin.
- **HTTP caching:**
  - `POST /mcp` returns `Cache-Control: no-store`, `ETag: "md2mcp-<buildHash[:16]>"`, and `X-Md2Mcp-Build-Hash: <buildHash>`.
  - `GET /health` returns `Cache-Control: public, max-age=60` and supports `If-None-Match` (`304 Not Modified`).
  - Isolate-level memoization in `CloudflareAssetsArtifactReader` resets automatically on every new Worker deployment.

## 3. Cloudflare Setup & Minimal Permissions

### Required GitHub Secrets (NEVER committed to Git)

| Secret | Purpose |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Scoped Cloudflare API token with **Account → Workers Scripts: Edit** and **Account → Cloudflare Pages: Edit** only. |
| `CLOUDFLARE_ACCOUNT_ID` | Target Cloudflare Account ID. |

### Optional GitHub Repository Variables (`vars`)

| Variable | Example | Purpose |
| --- | --- | --- |
| `CLOUDFLARE_WORKER_NAME` | `my-docs-mcp` | Production Worker name (preview uses `<name>-preview`). |
| `CLOUDFLARE_PAGES_PROJECT` | `my-docs-site` | Cloudflare Pages project for static HTML site. |
| `ALLOWED_ORIGINS` | `https://docs.example.com` | Optional comma-separated browser CORS allowlist. Non-browser MCP clients do not require this. |
| `PREVIEW_MCP_URL` | `https://my-docs-mcp-preview.<subd>.workers.dev/mcp` | Preview endpoint verified by `smoke-test-mcp.mjs`. |
| `PRODUCTION_MCP_URL` | `https://mcp.example.com/mcp` | Production endpoint verified by `smoke-test-mcp.mjs`. |

### Preview & Production Environments

- **Pull Requests:** `.github/workflows/deploy-cloudflare.yml` builds, runs tests, deploys `<worker>-preview` + Pages preview branch, and runs `scripts/smoke-test-mcp.mjs`.
- **Merge to `main`:** builds, runs tests, deploys production Worker + Pages `main`, and verifies `buildHash` via `scripts/smoke-test-mcp.mjs`.

## 4. Post-Deploy MCP Smoke Test

Run manually or in CI against any deployed or local endpoint:

```bash
node scripts/smoke-test-mcp.mjs \
  --url https://mcp.example.com/mcp \
  --expected-build-hash <64-char-sha256>
```

Verifies `/health`, `GET /mcp -> 405`, `initialize`, `resources/list`, `resources/read` (catalog + document), `tools/list`, and `tools/call` across all 4 tools (`list_documents`, `get_document`, `search_documents`, `get_document_metadata`).

## 5. Rollback Procedure

1. **Instant Worker + MCP Artifacts Rollback (Cloudflare Workers):**
   ```bash
   # List recent immutable Worker deployments (each includes its atomic ASSETS bundle)
   npx wrangler deployments list --name <worker-name>

   # Roll back immediately to the previous healthy version
   npx wrangler rollback --name <worker-name>
   ```
2. **Instant Static Site Rollback (Cloudflare Pages):**
   - In Cloudflare Dashboard → **Workers & Pages → `<pages-project>` → Deployments**, click **Rollback to this deployment** on the previous healthy build.
3. **Git-Level Rollback (Permanent Source of Truth):**
   - Run `git revert <commit-sha>` on `main` and push; CI rebuilds deterministically and re-verifies with the MCP smoke test.

## 6. Real Quotas, Costs, and Free-Tier Limits (No SLA)

> **Important:** Hosting is **not unlimited**, and free tiers provide **no availability SLA**. Exceeding quotas may throttle requests or require a paid upgrade.

| Service | Free Tier Limit | Practical Implication for `md2mcp` |
| --- | --- | --- |
| **Cloudflare Workers Free** | **100,000 requests/day** (account-wide, resets 00:00 UTC) | Shared across all Workers and Pages Functions on the account. |
| **Cloudflare Workers CPU** | **10 ms active CPU/invocation** | Isolate memoization + compact static `index.json` keep lexical search well below 10 ms; very large doc sets (> several thousand docs) may require Paid Workers ($5/mo for 30s CPU). |
| **Cloudflare Workers Memory** | **128 MB per isolate** | Limits maximum in-memory lexical index size. |
| **Cloudflare Workers Subrequests** | **50 subrequests/invocation** | Zero external fetches; `ASSETS` reads are cached in isolate memory. |
| **Cloudflare Pages Free** | **Unlimited static asset bandwidth**, max **20,000 files/site**, max **25 MiB/file**, **500 builds/month** | Static HTML/CSS/JS requests do not consume Workers request quota. |

## 7. Alternative Hosting Recipes (Portability)

### Static Site on GitHub Pages (No Cloudflare Required)

Because `dist/md2mcp/site/` is plain static HTML/CSS/JS + `index.json`, you can publish it to GitHub Pages with `actions/upload-pages-artifact@v3` + `actions/deploy-pages@v4`:

```yaml
- name: Build static site
  run: node md2mcp/packages/cli/dist/bin.js build --root .
- name: Upload GitHub Pages artifact
  uses: actions/upload-pages-artifact@v3
  with:
    path: dist/md2mcp/site
- name: Deploy to GitHub Pages
  uses: actions/deploy-pages@v4
```

Set `site.basePath: /<repo-name>/` in `md2mcp.yml` when hosting on a GitHub Pages project subpath.

### MCP Endpoint on Node.js / Container (Documented Path)

See [Runtime Adapters Guide](./runtime-adapters.md) for the exact `FilesystemArtifactReader` + Web Standard HTTP adapter path to host `@md2mcp/mcp-core` inside a Node.js 22+ container or Deno/Bun runtime without changing any MCP Tools or Resources. *(Note: Only the Cloudflare Workers adapter is automated and E2E-tested in the MVP.)*
