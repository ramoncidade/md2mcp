# Adopting md2mcp in Another Markdown Repository

Any Git repository containing Markdown documentation can publish a static documentation website and a read-only remote MCP endpoint **without copying Markdown files or modifying `md2mcp` code**.

## Step 1: Add `md2mcp.yml` to Your Repository Root

Create `md2mcp.yml` describing which Markdown files to include and which internal/draft directories to exclude:

```yaml
version: 1
project:
  name: Your Project Docs
  description: Architecture, schemas, and developer guides.
  defaultLang: en
  version: 1.0.0
source:
  root: .
  include:
    - README.md
    - docs/**/*.md
  exclude:
    - docs/internal/**
    - docs/drafts/**
output:
  dir: dist/md2mcp
site:
  basePath: /
  repositoryUrl: https://github.com/<org>/<repo>
mcp:
  serverName: your-project-docs
  uriPrefix: md2mcp://docs/
validation:
  failOnBrokenLinks: true
  failOnEmptyDocuments: false
```

Optionally add YAML frontmatter (`id`, `title`, `description`, `category`, `tags`, `visibility: public | internal | draft`, `order`) to any Markdown document. Documents without frontmatter still work cleanly via deterministic fallback rules.

## Step 2: Add the Reusable CI/CD Workflow

Create `.github/workflows/publish-docs-mcp.yml` in your repository:

```yaml
name: Publish Docs & MCP (md2mcp)

on:
  pull_request:
    paths: ["README.md", "docs/**", "md2mcp.yml"]
  push:
    branches: [main]
    paths: ["README.md", "docs/**", "md2mcp.yml"]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  publish:
    uses: ramoncidade/md2mcp/.github/workflows/reusable-publish-cloudflare.yml@main
    with:
      md2mcp_ref: main
      docs_config: md2mcp.yml
      environment: ${{ github.event_name == 'pull_request' && 'preview' || 'production' }}
      worker_name: your-project-docs-mcp
      pages_project: your-project-docs
      mcp_url: ${{ vars.PRODUCTION_MCP_URL || '' }}
    secrets:
      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
      CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
```

## Step 3: Configure Secrets & Connect MCP Clients

1. Add `CLOUDFLARE_API_TOKEN` (scoped to `Workers Scripts:Edit` + `Cloudflare Pages:Edit`) and `CLOUDFLARE_ACCOUNT_ID` in **GitHub Settings → Secrets and variables → Actions**.
2. Push a Markdown change to `main` (or open a PR for preview).
3. Connect Codex CLI or any Streamable HTTP MCP client:
   ```bash
   codex mcp add your-project-docs --url https://<your-worker-domain>/mcp
   ```
4. Verify your published endpoint with:
   ```bash
   node scripts/smoke-test-mcp.mjs --url https://<your-worker-domain>/mcp
   ```

## Alternative Static Site Hosting (No Cloudflare Pages)

If you prefer GitHub Pages, Netlify, or S3 for the human-facing static site, run `md2mcp build` in CI and publish `dist/md2mcp/site/` to your static host independently of the MCP endpoint.
