import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  ARTIFACT_FORMAT_VERSION,
  buildArtifacts,
  isArtifactManifest,
  isLexicalIndex,
  searchLexicalIndex,
  validateProject,
  type DocumentArtifact,
  type LexicalIndex,
} from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MINIMAL_FIXTURE = path.resolve(__dirname, "../../../fixtures/minimal-docs");

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "md2mcp-issue4-"));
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

describe("Deterministic Markdown build and artifact index", () => {
  it("builds versioned manifest, lexical index, normalized docs, and assets from fixture repository", () => {
    const outDirA = path.join(createTempDir(), "out");
    // Copy fixture into a temp workspace so output stays inside workspace root
    const workspace = createTempDir();
    mkdirSync(path.join(workspace, "docs/assets"), { recursive: true });
    mkdirSync(path.join(workspace, "docs/internal"), { recursive: true });

    for (const rel of [
      "md2mcp.yml",
      "README.md",
      "docs/architecture.md",
      "docs/setup.md",
      "docs/internal/secret-notes.md",
      "docs/assets/diagram.svg",
    ]) {
      writeFileSync(
        path.join(workspace, rel),
        readFileSync(path.join(MINIMAL_FIXTURE, rel))
      );
    }

    const build1 = buildArtifacts({ workspaceRoot: workspace, outputDir: "dist/run1" });
    const build2 = buildArtifacts({ workspaceRoot: workspace, outputDir: "dist/run2" });

    expect(build1.ok).toBe(true);
    expect(build2.ok).toBe(true);
    expect(build1.manifest).not.toBeNull();
    expect(build1.manifest?.formatVersion).toBe(ARTIFACT_FORMAT_VERSION);
    expect(build1.manifest?.buildHash).toBe(build2.manifest?.buildHash);

    // Byte-for-byte determinism check across repeated builds
    const manifest1Text = readFileSync(
      path.join(build1.artifactsDir!, "manifest.json"),
      "utf8"
    );
    const manifest2Text = readFileSync(
      path.join(build2.artifactsDir!, "manifest.json"),
      "utf8"
    );
    expect(manifest1Text).toBe(manifest2Text);

    const index1Text = readFileSync(
      path.join(build1.artifactsDir!, "index.json"),
      "utf8"
    );
    const index2Text = readFileSync(
      path.join(build2.artifactsDir!, "index.json"),
      "utf8"
    );
    expect(index1Text).toBe(index2Text);

    // Verify internal/excluded document NEVER enters manifest, index, or docs
    expect(manifest1Text).not.toContain("secret-notes");
    expect(index1Text).not.toContain("secret-notes");

    const parsedManifest = JSON.parse(manifest1Text);
    const parsedIndex = JSON.parse(index1Text) as LexicalIndex;
    expect(isArtifactManifest(parsedManifest)).toBe(true);
    expect(isLexicalIndex(parsedIndex)).toBe(true);

    // Verify full document can be served purely from generated artifacts
    const homeArtifactPath = path.join(build1.artifactsDir!, "docs/home.json");
    expect(existsSync(homeArtifactPath)).toBe(true);
    const homeDoc = JSON.parse(
      readFileSync(homeArtifactPath, "utf8")
    ) as DocumentArtifact;
    expect(homeDoc.id).toBe("home");
    expect(homeDoc.uri).toBe("md2mcp://docs/home");
    expect(homeDoc.markdown).toContain("# Minimal Docs Home");
    expect(homeDoc.links.map((l) => l.targetId)).toEqual([
      "docs/architecture",
      "docs/setup",
    ]);
    expect(
      existsSync(path.join(build1.artifactsDir!, "assets/docs/assets/diagram.svg"))
    ).toBe(true);

    // Verify lexical search over static index
    const search = searchLexicalIndex(parsedIndex, "architecture mcp");
    expect(search.total).toBeGreaterThanOrEqual(1);
    expect(search.results[0]?.id).toBe("docs/architecture");

    // Unused variable cleanup check
    expect(outDirA).toBeTruthy();
  });

  it("handles Unicode content, empty documents, duplicate IDs, broken links, and large content", () => {
    const dir = createTempDir();

    // 1. Duplicate IDs
    writeFileSync(path.join(dir, "a.md"), "---\nid: shared-id\n---\n# Doc A\n");
    writeFileSync(path.join(dir, "b.md"), "---\nid: shared-id\n---\n# Doc B\n");

    const dupResult = validateProject({ workspaceRoot: dir });
    expect(dupResult.ok).toBe(false);
    expect(dupResult.diagnostics.some((d) => d.code === "DUPLICATE_DOCUMENT_ID")).toBe(
      true
    );

    // 2. Broken internal link & broken asset link
    const brokenDir = createTempDir();
    writeFileSync(
      path.join(brokenDir, "doc.md"),
      "# Broken\n\nSee [Missing](./nope.md) and ![Img](./missing.png)\n"
    );
    const brokenResult = validateProject({ workspaceRoot: brokenDir });
    expect(brokenResult.ok).toBe(false);
    const brokenCodes = brokenResult.diagnostics.map((d) => d.code);
    expect(brokenCodes).toContain("BROKEN_INTERNAL_LINK");
    expect(brokenCodes).toContain("BROKEN_ASSET_LINK");

    // 3. Empty document warning vs fail + Unicode search + large valid document
    const edgeDir = createTempDir();
    writeFileSync(path.join(edgeDir, "empty.md"), "---\ntitle: Empty Doc\n---\n   \n");
    writeFileSync(
      path.join(edgeDir, "portugues.md"),
      "# Documentação Técnica\n\nImplementação de busca léxica com normalização Unicode.\n"
    );
    writeFileSync(
      path.join(edgeDir, "large.md"),
      `# Large Reference\n\n${"technical architecture documentation ".repeat(4000)}\n`
    );

    const edgeBuild = buildArtifacts({ workspaceRoot: edgeDir });
    expect(edgeBuild.ok).toBe(true);
    expect(
      edgeBuild.diagnostics.some(
        (d) => d.code === "EMPTY_DOCUMENT" && d.severity === "warning"
      )
    ).toBe(true);

    const unicodeSearch = searchLexicalIndex(
      edgeBuild.lexicalIndex!,
      "documentacao lexica"
    );
    expect(unicodeSearch.results[0]?.id).toBe("portugues");

    const largeSearch = searchLexicalIndex(edgeBuild.lexicalIndex!, "architecture");
    expect(largeSearch.results.some((r) => r.id === "large")).toBe(true);
  });
});
