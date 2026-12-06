# Configuration & Markdown Ingestion Contract

This guide specifies how any Git repository configures `md2mcp` and how Markdown documents, frontmatter, IDs, URIs, links, and assets are ingested and validated.

## 1. Configuration File

Place `md2mcp.yml` (or `md2mcp.yaml` / `md2mcp.json`) at the root of your repository. All fields are optional and validated against [`schemas/md2mcp.config.schema.json`](../schemas/md2mcp.config.schema.json).

### Minimal Example

```yaml
version: 1
project:
  name: My Technical Docs
source:
  include:
    - README.md
    - docs/**/*.md
  exclude:
    - docs/internal/**
```

### Full Reference Example

```yaml
version: 1
project:
  name: Platform Documentation
  description: Architecture guides, ADRs, and API references.
  defaultLang: en
  version: 1.0.0
source:
  root: .
  include:
    - README.md
    - docs/**/*.md
  exclude:
    - docs/drafts/**
  allowSymlinksWithinRoot: false
  defaultVisibility: public
  allowedAssetExtensions:
    - .png
    - .jpg
    - .jpeg
    - .gif
    - .webp
    - .svg
    - .pdf
    - .txt
    - .json
    - .yaml
    - .yml
output:
  dir: dist/md2mcp
site:
  basePath: /
  mcpEndpointUrl: https://mcp.example.com/mcp
  repositoryUrl: https://github.com/org/repo
mcp:
  serverName: my-docs
  uriPrefix: md2mcp://docs/
limits:
  maxDocumentBytes: 524288
  maxAssetBytes: 2097152
  maxDocuments: 2000
validation:
  failOnBrokenLinks: true
  failOnEmptyDocuments: false
```

### Mandatory Security Excludes (Always Enforced)

Hidden files/directories (`.git`, `.*`), `node_modules/**`, `dist/**`, `build/**`, `.wrangler/**`, `**/*.env*`, `**/*.pem`, `**/*.key`, `**/*.p12`, `secrets/**`, and the configured `output.dir` are always excluded regardless of `source.include`.

## 2. Frontmatter Convention

```markdown
---
id: architecture/overview
title: System Architecture Overview
description: High-level design of the platform components.
category: architecture
tags:
  - architecture
  - design
version: 2.0.0
lang: en
visibility: public
order: 10
---

# System Architecture Overview
```

| Field | Type | Default / Fallback | Notes |
| --- | --- | --- | --- |
| `id` | `string` | Derived from relative path | Overrides path-derived ID so URIs remain stable across file moves. |
| `title` | `string` | First `# H1` heading or humanized filename | Sanitized (HTML/control chars stripped, max 200 chars). |
| `description` | `string` | First plain-text paragraph (max 500 chars) | Sanitized plain text. |
| `category` | `string` | First directory segment or `general` | Lowercase ASCII slug (max 64 chars). |
| `tags` | `string[]` | `[]` | Deduplicated, sorted lowercase slugs (max 20 tags). |
| `version` | `string` | `project.version` (`1.0.0`) | Max 64 chars. |
| `lang` | `string` | `project.defaultLang` (`en`) | BCP-47 tag (e.g., `en`, `pt-BR`). |
| `visibility` | `public \| internal \| draft` | `source.defaultVisibility` (`public`) | Only `public` documents enter published artifacts, site, and MCP. |
| `order` | `number` | Lexicographic fallback | Optional numeric navigation sort hint. |

## 3. Deterministic ID & URI Rules

1. If `frontmatter.id` is provided, it is normalized to lowercase POSIX segments and validated against `/^[a-z0-9](?:[a-z0-9/_-]{0,126}[a-z0-9])?$/`.
2. Otherwise, the path relative to `source.root` is stripped of `.md`/`.markdown`, NFKD diacritic-folded, and slugified:
   - `README.md` -> `index` -> `md2mcp://docs/index`
   - `docs/Guides/Getting Started.md` -> `docs/guides/getting-started` -> `md2mcp://docs/docs/guides/getting-started`
   - `docs/api/index.md` -> `docs/api` -> `md2mcp://docs/docs/api`
3. Duplicate IDs produce a hard `DUPLICATE_DOCUMENT_ID` error naming both source files.

## 4. Relative Links, Images, and Attachments

- External (`https://`, `http://`, `mailto:`) and in-document anchors (`#heading`) are preserved without fetching remote URLs.
- Relative `.md` links are resolved against the document directory, checked against workspace containment, and mapped to target document IDs.
- Relative images/attachments must stay inside `source.root`, match `source.allowedAssetExtensions`, and respect `limits.maxAssetBytes`.
- Dangerous URL schemes (`javascript:`, `vbscript:`, `file:`, non-image `data:`) fail validation with exact file and line numbers.

## 5. Diagnostic Error Contract

Every validation and parsing error uses the structured format:

```text
[ERROR][CODE] relative/path.md:LINE:COLUMN: Actionable message (hint: ...)
```
