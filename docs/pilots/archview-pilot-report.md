# ArchView Pilot Integration Report (Issue #8)

- **Consumer Repository:** `ramoncidade/arch-viewer` (PR [#28](https://github.com/ramoncidade/arch-viewer/pull/28))
- **Platform:** `md2mcp` (`@md2mcp/core`, `@md2mcp/cli`, `@md2mcp/site`, `@md2mcp/mcp-core`, `@md2mcp/cloudflare-worker`)
- **Date:** 2026-12-06

## 1. Pilot Scope & Zero-Duplication Integration

ArchView was configured as the first real external consumer of `md2mcp` by adding only two files in `ramoncidade/arch-viewer`:

1. `md2mcp.yml`: declarative configuration selecting `README.md`, `docs/ARCHITECTURE-AND-FUNCTIONAL-SPEC.md`, and `docs/agents/**/*.md`, while explicitly excluding `docs/internal/**`, `docs/drafts/**`, and `docs/agents/ux-design-agent.md`.
2. `.github/workflows/publish-docs-mcp.yml`: triggers validation, deterministic build, Cloudflare deployment, and MCP smoke testing via `ramoncidade/md2mcp/.github/workflows/reusable-publish-cloudflare.yml@main` whenever Markdown files change.

**Zero Markdown files were moved, copied, or edited in ArchView.**

## 2. Measured Build, Artifact, and Runtime Metrics

Measured directly against a fresh clone of `ramoncidade/arch-viewer@main` running on live Cloudflare `workerd` with `env.ASSETS`:

| Metric | Measured Value |
| --- | --- |
| Deterministic `buildHash` | `1741bcad0e7879f9de1118e42d8142d13f52542b3543b4a68697a0e0e87d5d64` |
| Published Markdown documents | **13** (`14,623` words) |
| Validated JSON schema/example assets | **4** (`archview.schema.json` + 3 `.archview.json` examples) |
| Generated static site pages | **15** (`index.html`, `404.html`, 13 document pages) |
| `buildArtifacts()` execution time | **254 ms** |
| `generateStaticSite()` execution time | **61 ms** (**315 ms total build**) |
| `manifest.json` size | **46.73 KiB** |
| `index.json` (lexical index) size | **335.48 KiB** |
| Total `artifacts/` directory size | **700.71 KiB** (19 files) |
| Total `site/` directory size | **770.88 KiB** (25 files) |
| Excluded doc (`ux-design-agent.md`) leaked | **false** (0 occurrences in manifest, index, site, or MCP) |
| Human site ↔ MCP consistency | **true** (matching content & `buildHash`) |
| Post-deploy `smoke-test-mcp.mjs` | **PASSED** (`14` MCP Resources, `4` Tools, `561 ms` total) |
| Warm `workerd` MCP execution time | **6–9 ms** server-side (`13.97 ms` avg / `16.44 ms` max client round-trip over 15 consecutive queries) |

## 3. Real AI Agent Search & Retrieval Validation

Executed with the official `@modelcontextprotocol/sdk` `Client` + `StreamableHTTPClientTransport` against live `workerd`:

| Query (`search_documents`) | Top-Ranked Document | Score |
| --- | --- | --- |
| `"relationship sync async persistence"` | `docs/agents/relationship-catalog` | `21.818` |
| `"schema 2.0 breaking"` | `docs/agents/schema-2-0` | `11.320` |
| `"mermaid compatibility export"` | `docs/agents/mermaid-compatibility` | `35.342` |
| `"cloud sync drive onedrive"` | `docs/agents/cloud-sync` | `57.702` |
| `"node catalog service database queue"` | `docs/architecture-and-functional-spec` (#1), `docs/agents/node-catalog` (#2) | `21.124` / `19.522` |

`resources/read` for `md2mcp://docs/docs/agents` returned the exact Agent Guide Markdown matching the generated static HTML page (`docs/docs/agents/index.html`).

## 4. Real-World Findings & Observed Limits

1. **Repository directory links discovered during pilot:** ArchView's `README.md` and `docs/agents/README.md` linked directly to directories (`[examples/](examples/)` and `[docs/agents/examples](docs/agents/examples)`). This surfaced a real usability gap in `md2mcp` and led directly to enhancing `@md2mcp/core`'s reference extractor to classify contained directory links (`kind: "directory"`, resolving to `README.md`/`index.md` when present) without relaxing extension allowlists for files.
2. **Broken link to excluded file:** Excluding `docs/agents/ux-design-agent.md` while `docs/agents/README.md` still links to it triggers a clear `[WARNING][BROKEN_INTERNAL_LINK]` diagnostic when `failOnBrokenLinks: false` (or fails CI if `failOnBrokenLinks: true`), making internal-link leakage immediately visible.
3. **Cloudflare Workers Free Tier headroom:** With 13 technical docs (14.6k words), `index.json` is 335 KiB and warm `workerd` requests complete in 6–9 ms. Scaling beyond ~200–500 large technical documents should consider index pruning/sharding or Cloudflare Workers Paid ($5/mo, 30s CPU) so JSON parsing on cold starts stays well inside CPU quotas.
