import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildDocumentUri,
  deriveDocumentIdFromPath,
  discoverMarkdownFiles,
  extractReferences,
  formatDiagnostic,
  loadConfig,
  parseFrontmatter,
  sanitizeMetadataText,
  validateConfigAgainstJsonSchema,
} from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MINIMAL_FIXTURE = path.resolve(__dirname, "../../../fixtures/minimal-docs");

const tempDirs: string[] = [];

function createTempWorkspace(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "md2mcp-issue3-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Configuration schema and loader", () => {
  it("loads the minimal fixture repository without complex config", () => {
    const { config, diagnostics } = loadConfig(MINIMAL_FIXTURE);
    expect(diagnostics).toHaveLength(0);
    expect(config).not.toBeNull();
    expect(config?.project.name).toBe("Minimal Example Docs");
    expect(config?.mcp.uriPrefix).toBe("md2mcp://docs/");
    expect(config?.source.effectiveExclude).toContain("docs/internal/**");
    expect(config?.source.effectiveExclude).toContain(".git/**");
  });

  it("supports zero-config repositories using safe defaults", () => {
    const dir = createTempWorkspace();
    writeFileSync(path.join(dir, "README.md"), "# Hello\n");

    const { config, diagnostics } = loadConfig(dir);
    expect(diagnostics).toHaveLength(0);
    expect(config).not.toBeNull();
    expect(config?.source.include).toEqual(["**/*.md"]);
    expect(config?.source.allowSymlinksWithinRoot).toBe(false);
  });

  it("validates examples against the published JSON Schema and rejects unknown keys", () => {
    expect(validateConfigAgainstJsonSchema({ version: 1 })).toHaveLength(0);
    const errors = validateConfigAgainstJsonSchema({
      version: 1,
      unknownField: true,
    });
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]?.code).toBe("CONFIG_SCHEMA_ERROR");
  });

  it("reports YAML syntax errors with file and line numbers", () => {
    const dir = createTempWorkspace();
    writeFileSync(path.join(dir, "md2mcp.yml"), "version: 1\nproject:\n  name: [unclosed\n");

    const { config, diagnostics } = loadConfig(dir);
    expect(config).toBeNull();
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(diagnostics[0]?.code).toBe("CONFIG_PARSE_ERROR");
    expect(diagnostics[0]?.file).toBe("md2mcp.yml");
    expect(diagnostics[0]?.line).toBeGreaterThanOrEqual(2);
    expect(formatDiagnostic(diagnostics[0]!)).toContain("md2mcp.yml:");
  });

  it("rejects path traversal in source.root, output.dir, and explicit config path", () => {
    const dir = createTempWorkspace();

    const outsideCfg = loadConfig(dir, "../outside.yml");
    expect(outsideCfg.config).toBeNull();
    expect(outsideCfg.diagnostics[0]?.code).toBe("PATH_TRAVERSAL");

    writeFileSync(
      path.join(dir, "md2mcp.yml"),
      "version: 1\nsource:\n  root: ../outside\n"
    );
    const badSource = loadConfig(dir);
    expect(badSource.config).toBeNull();
    expect(badSource.diagnostics[0]?.code).toBe("PATH_TRAVERSAL");

    writeFileSync(
      path.join(dir, "md2mcp.yml"),
      "version: 1\noutput:\n  dir: ../../etc\n"
    );
    const badOutput = loadConfig(dir);
    expect(badOutput.config).toBeNull();
    expect(badOutput.diagnostics[0]?.code).toBe("PATH_TRAVERSAL");
  });
});

describe("Frontmatter parsing and metadata sanitization", () => {
  it("parses valid frontmatter and sanitizes HTML/control characters", () => {
    const raw = [
      "---",
      "id: Guides/Intro",
      "title: \"<b>Hello</b>\u0007 World\"",
      "description: \"Safe <script>alert(1)</script> summary\"",
      "category: Core Architecture",
      "tags:",
      "  - MCP",
      "  - café",
      "  - mcp",
      "version: 2.1.0",
      "lang: pt-BR",
      "visibility: public",
      "order: 3",
      "---",
      "# Body",
    ].join("\n");

    const result = parseFrontmatter(raw, "docs/intro.md");
    expect(result.diagnostics).toHaveLength(0);
    expect(result.frontmatter).toEqual({
      id: "guides/intro",
      title: "Hello World",
      description: "Safe alert(1) summary",
      category: "core-architecture",
      tags: ["cafe", "mcp"],
      version: "2.1.0",
      lang: "pt-BR",
      visibility: "public",
      order: 3,
    });
    expect(result.bodyStartLine).toBe(15);
  });

  it("rejects executable YAML tags and malformed frontmatter with line numbers", () => {
    const unsafe = "---\ntitle: !!js/function 'function(){ return 1; }'\n---\n# Hi";
    const unsafeResult = parseFrontmatter(unsafe, "docs/evil.md");
    expect(unsafeResult.diagnostics[0]?.code).toBe("FRONTMATTER_UNSAFE_TAG");
    expect(unsafeResult.diagnostics[0]?.line).toBe(2);

    const unterminated = "---\ntitle: Missing close\n# Body";
    const unterminatedResult = parseFrontmatter(unterminated, "docs/bad.md");
    expect(unterminatedResult.diagnostics[0]?.code).toBe("FRONTMATTER_SYNTAX_ERROR");
  });

  it("derives deterministic IDs and URIs including Unicode normalization", () => {
    expect(deriveDocumentIdFromPath("README.md")).toBe("index");
    expect(deriveDocumentIdFromPath("docs/Arquitetura/Visão Geral.md")).toBe(
      "docs/arquitetura/visao-geral"
    );
    expect(deriveDocumentIdFromPath("docs/api/index.md")).toBe("docs/api");
    expect(buildDocumentUri("md2mcp://docs/", "docs/api")).toBe(
      "md2mcp://docs/docs/api"
    );
    expect(sanitizeMetadataText("  <i>Title</i>\n\tNext  ", 50)).toBe(
      "Title Next"
    );
  });
});

describe("Reference extraction and link security", () => {
  it("classifies relative documents, assets, anchors, external links and blocks dangerous schemes/traversal", () => {
    const root = createTempWorkspace();
    const md = [
      "See [Arch](./architecture.md#layers) and [External](https://example.com).",
      "Jump to [Top](#top).",
      "![Logo](./assets/logo.svg)",
      "Bad [XSS](javascript:alert(1)).",
      "Escape [Secret](../../etc/passwd.md).",
      "Bad Asset [Script](./assets/run.exe).",
    ].join("\n");

    const result = extractReferences(md, "docs/guide.md", root, 1, [".svg", ".png"]);
    expect(result.references).toEqual([
      {
        kind: "document",
        rawTarget: "./architecture.md#layers",
        resolvedPath: "docs/architecture.md",
        fragment: "layers",
        isImage: false,
        line: 1,
      },
      {
        kind: "external",
        rawTarget: "https://example.com",
        isImage: false,
        line: 1,
      },
      {
        kind: "anchor",
        rawTarget: "#top",
        fragment: "top",
        isImage: false,
        line: 2,
      },
      {
        kind: "asset",
        rawTarget: "./assets/logo.svg",
        resolvedPath: "docs/assets/logo.svg",
        isImage: true,
        line: 3,
      },
    ]);

    const codes = result.diagnostics.map((d) => d.code);
    expect(codes).toContain("DANGEROUS_LINK_SCHEME");
    expect(codes).toContain("PATH_TRAVERSAL");
    expect(codes).toContain("DISALLOWED_ASSET_EXTENSION");
  });

  it("classifies contained directory links without failing as disallowed assets", () => {
    const root = createTempWorkspace();
    mkdirSync(path.join(root, "docs/examples"), { recursive: true });
    mkdirSync(path.join(root, "docs/guides"), { recursive: true });
    writeFileSync(path.join(root, "docs/guides/README.md"), "# Guides\n");

    const md = "See [Examples](./examples/) and [Guides](./guides/).\n";
    const result = extractReferences(md, "docs/README.md", root, 1, [".json"]);

    expect(result.diagnostics).toHaveLength(0);
    expect(result.references).toEqual([
      {
        kind: "directory",
        rawTarget: "./examples/",
        resolvedPath: "docs/examples",
        isImage: false,
        line: 1,
      },
      {
        kind: "document",
        rawTarget: "./guides/",
        resolvedPath: "docs/guides/README.md",
        isImage: false,
        line: 1,
      },
    ]);
  });
});

describe("Secure workspace discovery", () => {
  it("respects include/exclude globs and mandatory security excludes", () => {
    const { config } = loadConfig(MINIMAL_FIXTURE);
    expect(config).not.toBeNull();

    const discovery = discoverMarkdownFiles(config!);
    expect(discovery.diagnostics).toHaveLength(0);
    expect(discovery.files.map((f) => f.relativePosixPath)).toEqual([
      "README.md",
      "docs/architecture.md",
      "docs/setup.md",
    ]);
  });

  it("excludes hidden files, node_modules, secrets and rejects binary files, oversized files, and escaping symlinks", () => {
    const dir = createTempWorkspace();
    const outsideDir = createTempWorkspace();

    writeFileSync(path.join(outsideDir, "secret.md"), "# Secret Outside Root\n");
    writeFileSync(path.join(dir, "valid.md"), "# Valid\n");
    writeFileSync(path.join(dir, ".hidden.md"), "# Hidden\n");
    mkdirSync(path.join(dir, "node_modules"), { recursive: true });
    writeFileSync(path.join(dir, "node_modules/pkg.md"), "# Dep\n");
    mkdirSync(path.join(dir, "secrets"), { recursive: true });
    writeFileSync(path.join(dir, "secrets/keys.md"), "# Secret\n");

    // Binary file masquerading as Markdown
    writeFileSync(path.join(dir, "binary.md"), Buffer.from([0x00, 0x01, 0x02, 0xff]));

    // Oversized file (over 2048 bytes configured limit)
    writeFileSync(path.join(dir, "huge.md"), "a".repeat(3000));

    // Symlink escaping workspace root
    symlinkSync(
      path.join(outsideDir, "secret.md"),
      path.join(dir, "escape-link.md")
    );

    writeFileSync(
      path.join(dir, "md2mcp.yml"),
      [
        "version: 1",
        "source:",
        "  allowSymlinksWithinRoot: true",
        "limits:",
        "  maxDocumentBytes: 2048",
      ].join("\n")
    );

    const { config } = loadConfig(dir);
    expect(config).not.toBeNull();

    const discovery = discoverMarkdownFiles(config!);
    expect(discovery.files.map((f) => f.relativePosixPath)).toEqual(["valid.md"]);

    const codes = discovery.diagnostics.map((d) => d.code);
    expect(codes).toContain("BINARY_FILE_REJECTED");
    expect(codes).toContain("FILE_TOO_LARGE");
    expect(codes).toContain("SYMLINK_ESCAPE");
  });

  it("rejects even internal symlinks when allowSymlinksWithinRoot is false (default)", () => {
    const dir = createTempWorkspace();
    writeFileSync(path.join(dir, "real.md"), "# Real\n");
    symlinkSync(path.join(dir, "real.md"), path.join(dir, "link.md"));

    const { config } = loadConfig(dir);
    expect(config).not.toBeNull();

    const discovery = discoverMarkdownFiles(config!);
    expect(discovery.files.map((f) => f.relativePosixPath)).toEqual(["real.md"]);
    expect(discovery.diagnostics.map((d) => d.code)).toContain("SYMLINK_REJECTED");
  });
});
