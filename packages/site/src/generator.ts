import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  isArtifactManifest,
  isLexicalIndex,
  type ArtifactManifest,
  type DocumentArtifact,
  type LexicalIndex,
} from "@md2mcp/core/artifacts";
import { CLIENT_SEARCH_JS } from "./assets/client-search.js";
import { SITE_CSS } from "./assets/styles.js";
import {
  renderDocumentPage,
  renderHomePage,
  renderNotFoundPage,
  renderSitemapXml,
} from "./templates.js";

export interface GenerateSiteResult {
  readonly siteDir: string;
  readonly buildHash: string;
  readonly pagesGenerated: number;
  readonly assetsCopied: number;
}

/**
 * Generates a completely static documentation website strictly from pre-built
 * artifacts (`manifest.json`, `index.json`, `docs/<id>.json`, `assets/*`).
 * Never reads original source Markdown files.
 */
export function generateStaticSite(
  artifactsDir: string,
  siteDir: string
): GenerateSiteResult {
  const manifestPath = path.join(artifactsDir, "manifest.json");
  const indexPath = path.join(artifactsDir, "index.json");

  if (!existsSync(manifestPath)) {
    throw new Error(`Artifact manifest not found: ${manifestPath}`);
  }
  if (!existsSync(indexPath)) {
    throw new Error(`Artifact lexical index not found: ${indexPath}`);
  }

  const parsedManifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (!isArtifactManifest(parsedManifest)) {
    throw new Error(`Invalid manifest.json structure at ${manifestPath}`);
  }
  const manifest: ArtifactManifest = parsedManifest;

  const parsedIndex: unknown = JSON.parse(readFileSync(indexPath, "utf8"));
  if (!isLexicalIndex(parsedIndex)) {
    throw new Error(`Invalid index.json structure at ${indexPath}`);
  }
  const lexicalIndex: LexicalIndex = parsedIndex;

  rmSync(siteDir, { recursive: true, force: true });
  mkdirSync(path.join(siteDir, "assets"), { recursive: true });

  // Write static CSS, client-side search script, and copies of manifest/index
  writeFileSync(path.join(siteDir, "assets/style.css"), SITE_CSS, "utf8");
  writeFileSync(path.join(siteDir, "assets/search.js"), CLIENT_SEARCH_JS, "utf8");
  copyFileSync(manifestPath, path.join(siteDir, "manifest.json"));
  copyFileSync(indexPath, path.join(siteDir, "index.json"));

  // Copy validated static attachments from artifacts/assets/*
  let assetsCopied = 0;
  for (const asset of manifest.assets) {
    const src = path.join(artifactsDir, asset.path);
    if (!existsSync(src)) {
      throw new Error(`Artifact asset missing: ${src}`);
    }
    const dest = path.join(siteDir, asset.path);
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    assetsCopied += 1;
  }

  // Render home, 404, robots.txt, sitemap.xml
  writeFileSync(
    path.join(siteDir, "index.html"),
    renderHomePage(manifest, lexicalIndex),
    "utf8"
  );
  writeFileSync(
    path.join(siteDir, "404.html"),
    renderNotFoundPage(manifest),
    "utf8"
  );
  writeFileSync(
    path.join(siteDir, "sitemap.xml"),
    renderSitemapXml(manifest),
    "utf8"
  );
  writeFileSync(
    path.join(siteDir, "robots.txt"),
    "User-agent: *\nAllow: /\n",
    "utf8"
  );

  // Render every document page from artifacts/docs/<id>.json
  const navById = new Map(manifest.navigation.map((n) => [n.id, n]));
  let pagesGenerated = 2; // index.html + 404.html

  for (const docEntry of manifest.documents) {
    const docPath = path.join(artifactsDir, docEntry.contentPath);
    if (!existsSync(docPath)) {
      throw new Error(`Normalized document artifact missing: ${docPath}`);
    }
    const doc = JSON.parse(readFileSync(docPath, "utf8")) as DocumentArtifact;
    const html = renderDocumentPage(manifest, doc, navById.get(doc.id));
    const pageDir = path.join(siteDir, "docs", doc.id);
    mkdirSync(pageDir, { recursive: true });
    writeFileSync(path.join(pageDir, "index.html"), html, "utf8");
    pagesGenerated += 1;
  }

  return {
    siteDir,
    buildHash: manifest.buildHash,
    pagesGenerated,
    assetsCopied,
  };
}
