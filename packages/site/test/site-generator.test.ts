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
import vm from "node:vm";
import { buildArtifacts } from "@md2mcp/core";
import { afterEach, describe, expect, it } from "vitest";
import { generateStaticSite } from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MINIMAL_FIXTURE = path.resolve(__dirname, "../../../fixtures/minimal-docs");

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "md2mcp-site-"));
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

describe("Static site generator from manifest artifacts", () => {
  it("generates full static site strictly from artifacts without reading source Markdown", () => {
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

    const built = buildArtifacts({ workspaceRoot: workspace, outputDir: "out" });
    expect(built.ok).toBe(true);
    const artifactsDir = built.artifactsDir!;

    // Delete original Markdown sources to prove site generator never touches them
    rmSync(path.join(workspace, "README.md"));
    rmSync(path.join(workspace, "docs"), { recursive: true, force: true });

    const siteDir1 = path.join(createTempDir(), "site1");
    const siteDir2 = path.join(createTempDir(), "site2");

    const gen1 = generateStaticSite(artifactsDir, siteDir1);
    const gen2 = generateStaticSite(artifactsDir, siteDir2);

    expect(gen1.buildHash).toBe(built.manifest?.buildHash);
    expect(gen1.pagesGenerated).toBe(5); // index + 404 + 3 docs
    expect(gen1.assetsCopied).toBe(1);

    // Determinism across repeated site generations
    const home1 = readFileSync(path.join(siteDir1, "index.html"), "utf8");
    const home2 = readFileSync(path.join(siteDir2, "index.html"), "utf8");
    expect(home1).toBe(home2);

    // Accessibility, semantic landmarks, inline offline search index, and metadata
    expect(home1).toContain('class="skip-link"');
    expect(home1).toContain('role="search"');
    expect(home1).toContain("window.__MD2MCP_INDEX__=");
    expect(home1).toContain("Minimal Example Docs");
    expect(home1).not.toContain("secret-notes");

    // Document page checks: rewritten internal links, asset src, prev/next, aria-current, URI
    const homeDocHtml = readFileSync(
      path.join(siteDir1, "docs/home/index.html"),
      "utf8"
    );
    expect(homeDocHtml).toContain('href="/docs/docs/architecture/"');
    expect(homeDocHtml).toContain('href="/docs/docs/setup/#requirements"');
    expect(homeDocHtml).toContain('src="/assets/docs/assets/diagram.svg"');
    expect(homeDocHtml).toContain('aria-current="page"');
    expect(homeDocHtml).toContain("md2mcp://docs/home");
    expect(
      existsSync(path.join(siteDir1, "assets/docs/assets/diagram.svg"))
    ).toBe(true);
    expect(existsSync(path.join(siteDir1, "404.html"))).toBe(true);
    expect(existsSync(path.join(siteDir1, "sitemap.xml"))).toBe(true);
    expect(existsSync(path.join(siteDir1, "robots.txt"))).toBe(true);

    // Verify client-side search script executes deterministically against generated index.json
    const searchScript = readFileSync(
      path.join(siteDir1, "assets/search.js"),
      "utf8"
    );
    const indexJson = JSON.parse(
      readFileSync(path.join(siteDir1, "index.json"), "utf8")
    );
    const sandbox: { module: { exports: Record<string, unknown> } } = {
      module: { exports: {} },
    };
    vm.runInNewContext(searchScript, sandbox);
    const searchFn = sandbox.module.exports["searchIndex"] as (
      idx: unknown,
      q: string,
      limit: number
    ) => Array<{ id: string }>;
    const hits = searchFn(indexJson, "architecture mcp", 5);
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0]?.id).toBe("docs/architecture");
  });

  it("escapes raw HTML in Markdown to prevent XSS and renders empty-state cleanly", () => {
    const workspace = createTempDir();
    writeFileSync(
      path.join(workspace, "xss.md"),
      "# Safe Doc\n\n<script>window.pwned = true;</script>\n"
    );

    const built = buildArtifacts({ workspaceRoot: workspace });
    expect(built.ok).toBe(true);

    const siteDir = path.join(createTempDir(), "site-xss");
    generateStaticSite(built.artifactsDir!, siteDir);

    const xssHtml = readFileSync(
      path.join(siteDir, "docs/xss/index.html"),
      "utf8"
    );
    expect(xssHtml).not.toContain("<script>window.pwned");
    expect(xssHtml).toContain("&lt;script&gt;");

    // Empty docs repo check
    const emptyWorkspace = createTempDir();
    const emptyBuild = buildArtifacts({ workspaceRoot: emptyWorkspace });
    expect(emptyBuild.ok).toBe(true);
    const emptySiteDir = path.join(createTempDir(), "site-empty");
    generateStaticSite(emptyBuild.artifactsDir!, emptySiteDir);
    const emptyHome = readFileSync(
      path.join(emptySiteDir, "index.html"),
      "utf8"
    );
    expect(emptyHome).toContain("No published documents yet");
  });
});
