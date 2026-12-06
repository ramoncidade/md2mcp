# Static Artifact Format Specification (v1.0.0)

`md2mcp build` compiles a Git Markdown repository into a deterministic, self-contained directory of static JSON and asset files under `<output.dir>/artifacts/`:

```text
<output.dir>/artifacts/
├── manifest.json          # Versioned catalog, metadata, navigation, categories, tags, hashes
├── index.json             # Static inverted lexical search index
├── docs/
│   ├── home.json          # Normalized document payload for id = "home"
│   └── docs/
│       └── setup.json     # Normalized document payload for id = "docs/setup"
└── assets/
    └── docs/assets/
        └── diagram.svg    # Copied allowlisted static attachments
```

## Determinism Guarantee

- No wall-clock timestamps exist inside `manifest.json`, `index.json`, or `docs/*.json`.
- Files are discovered and sorted lexicographically by POSIX relative path; categories, tags, and inverted index terms are sorted deterministically.
- `buildHash` is the SHA-256 digest of the canonical manifest payload.
- Running `md2mcp build` twice on identical inputs with the same tool version produces byte-for-byte identical files and identical `buildHash`.

## Single Source of Truth for Site & MCP

- **Static Site (`#5`)** consumes `manifest.json`, `index.json`, `docs/<id>.json`, and `assets/*`.
- **Portable MCP Runtime (`#6`)** consumes the exact same `manifest.json`, `index.json`, and `docs/<id>.json` through the `ArtifactReader` port without ever accessing GitHub or original repository files.

## Versioning Policy

- `formatVersion` uses SemVer (`1.0.0`).
- Additive fields bump minor versions; breaking structural changes bump major versions and are validated at runtime by `isArtifactManifest` and `isLexicalIndex`.
