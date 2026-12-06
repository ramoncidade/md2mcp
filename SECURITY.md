# Security Policy

## Scope & Threat Model

`md2mcp` processes untrusted or contributor-authored Markdown files at build time and serves pre-built read-only static documentation and MCP endpoints at runtime.

### Core Security Invariants

1. **No code execution from Markdown or configuration:**
   - Configuration uses declarative YAML/JSON (`md2mcp.yml`, `md2mcp.json`), never executable JS/TS config scripts.
   - YAML frontmatter is parsed strictly with YAML 1.2 safe schema (no custom tags or JS evaluation).
   - Markdown is rendered with raw HTML escaping enabled (`html: false`) to prevent XSS on the static site.
2. **Workspace containment:**
   - All `source.root`, `include`/`exclude` paths, relative links, images, and attachments are resolved and verified strictly inside the workspace boundary.
   - Path traversal (`..`) and symlinks escaping the allowed directory are rejected.
   - Hidden files, `.git`, `node_modules`, build directories, `.env`, private keys, and secrets directories are excluded by default.
3. **Read-only MCP runtime isolation:**
   - Runtime never accesses GitHub, the local repository filesystem, or external networks during MCP requests.
   - Every Resource URI and Tool document ID is allowlisted against the published `manifest.json`.
   - Request bodies, query strings, result counts, and response payloads enforce strict upper bounds.
   - Restrictive CORS never reflects arbitrary `Origin` headers or wildcard `*`.
   - Full document contents and internal stack traces are never logged or returned in error payloads.
4. **Secrets management:**
   - Deployment tokens (e.g., Cloudflare API tokens) must live exclusively in CI secrets and never in repositories or built artifacts.

## Reporting a Vulnerability

Please report security issues privately through GitHub Security Advisories on `ramoncidade/md2mcp` rather than opening a public issue. Include reproduction steps, affected package/version, and potential impact.
