# ADR-0002: Declarative Configuration Format and Markdown Ingestion Contract

- **Status:** Accepted
- **Date:** 2026-12-05
- **Epic:** [#1](https://github.com/ramoncidade/md2mcp/issues/1)
- **Task:** [#3](https://github.com/ramoncidade/md2mcp/issues/3)

## Context

`md2mcp` must allow any Git repository—regardless of programming language or hosting provider—to declare which Markdown documents are published, how stable IDs and URIs are assigned, what frontmatter metadata is supported, and what security invariants apply during ingestion.

## Decisions

### 1. Configuration File Format: `md2mcp.yml` (with `.yaml` and `.json` support)

We evaluated `md2mcp.config.ts` vs. declarative `md2mcp.yml` / `md2mcp.json`:

- **Why declarative YAML/JSON instead of `.ts` / `.js`:**
  1. **Zero code execution:** Reading configuration never executes arbitrary JavaScript/TypeScript from a consumer repository.
  2. **Language-agnostic adoption:** Repositories written in Python, Go, Rust, Java, or documentation-only repos can configure `md2mcp` without Node/TypeScript tooling or `package.json`.
  3. **JSON Schema validation & IDE autocomplete:** `schemas/md2mcp.config.schema.json` (Draft 2020-12) validates configs deterministically and provides editor autocomplete out of the box.
  4. **Zero-config fallback:** A minimal repository works even without a config file (`source.root = "."`, `source.include = ["**/*.md"]`).

### 2. Frontmatter Parsing & Metadata Sanitization

- Parsed strictly with YAML 1.2 safe core schema (`yaml` library, `strict: true`, `uniqueKeys: true`).
- Executable or custom tags (`!!js/*`, `!!python/*`, etc.) are explicitly rejected with exact file and line numbers.
- All text fields (`title`, `description`, `version`) are sanitized (HTML tags and control characters stripped, whitespace collapsed, length bounded).
- Supported fields: `id`, `title`, `description`, `category`, `tags`, `version`, `lang`, `visibility` (`public | internal | draft`), `order`.
- Documents without frontmatter are fully supported via deterministic fallback rules (first H1 heading or humanized filename for title, path-derived category and ID, `visibility: public`).

### 3. Deterministic Stable IDs and Resource URIs

- Explicit `frontmatter.id` takes precedence, keeping MCP Resource URIs and URLs stable across file moves/renames.
- Fallback IDs are derived deterministically from POSIX relative paths under `source.root` using NFKD diacritic folding and lowercase ASCII slugification (root `README.md` -> `index`, nested `foo/README.md` or `foo/index.md` -> `foo`).
- Canonical Resource URI: `${mcp.uriPrefix}${id}` (default `md2mcp://docs/<id>`).
- Duplicate IDs fail validation with actionable diagnostics naming both conflicting files.

### 4. Security & Containment Boundaries

- `source.root`, `output.dir`, explicit config paths, and all relative Markdown links/assets must resolve strictly inside the workspace root; `..` traversal and absolute paths are rejected.
- Symlinks are rejected by default (`allowSymlinksWithinRoot: false`); even when opted in, symlinks resolving outside the allowed root are always rejected (`SYMLINK_ESCAPE`).
- Mandatory default excludes always block hidden files/directories (`.git`, `.*`), `node_modules`, `dist`, `build`, `.wrangler`, `.env*`, `*.pem`, `*.key`, `*.p12`, and `secrets/**`.
- Binary files (NUL bytes or invalid UTF-8) are rejected even if named `.md`.
- Dangerous link schemes (`javascript:`, `vbscript:`, `file:`, non-image `data:`) and non-allowlisted attachment extensions are rejected with file and line diagnostics.
- Strict defaults bound ingestion size (`maxDocumentBytes: 512 KiB`, `maxAssetBytes: 2 MiB`, `maxDocuments: 2000`).

## Consequences

- Consumer repositories remain 100% decoupled from ArchView, Node.js config scripts, and Cloudflare.
- Build pipelines (#4), static site generation (#5), and MCP serving (#6) operate over a single validated, deterministic ingestion contract.
