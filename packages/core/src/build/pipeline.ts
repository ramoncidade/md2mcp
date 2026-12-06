import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  buildLexicalIndex,
  type LexicalBuildInputDocument,
} from "../artifacts/lexical.js";
import {
  ARTIFACT_FORMAT_VERSION,
  TOOL_VERSION,
  type ArtifactManifest,
  type AssetManifestEntry,
  type CategorySummary,
  type DocumentArtifact,
  type DocumentAssetReference,
  type DocumentInternalLink,
  type LexicalIndex,
  type ManifestDocumentEntry,
  type NavigationEntry,
  type TagSummary,
} from "../artifacts/types.js";
import { loadConfig } from "../config/loader.js";
import type { ResolvedMd2McpConfig } from "../config/schema.js";
import { hasErrors, type Md2McpDiagnostic } from "../diagnostics.js";
import { discoverMarkdownFiles } from "../ingestion/discover.js";
import { parseFrontmatter } from "../ingestion/frontmatter.js";
import {
  buildDocumentUri,
  deriveDocumentIdFromPath,
  humanizeFilename,
  sanitizeCategory,
} from "../ingestion/ids.js";
import {
  extractReferences,
  type ExtractedReference,
} from "../ingestion/references.js";
import { verifyFilesystemContainment } from "../security/paths.js";
import { extractMarkdownStructure } from "./markdown.js";

export interface PreparedDocument {
  readonly id: string;
  readonly uri: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly tags: readonly string[];
  readonly version: string;
  readonly lang: string;
  readonly order?: number;
  readonly sourcePath: string;
  readonly contentPath: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly wordCount: number;
  readonly headings: readonly { readonly depth: 1 | 2 | 3 | 4 | 5 | 6; readonly text: string; readonly slug: string }[];
  readonly markdown: string;
  readonly plainText: string;
  readonly rawReferences: readonly ExtractedReference[];
}

export interface ValidationPipelineResult {
  readonly ok: boolean;
  readonly config: ResolvedMd2McpConfig | null;
  readonly diagnostics: readonly Md2McpDiagnostic[];
  readonly manifest: ArtifactManifest | null;
  readonly lexicalIndex: LexicalIndex | null;
  readonly documents: readonly DocumentArtifact[];
  readonly assetFiles: ReadonlyMap<string, string>;
}

export interface BuildPipelineOptions {
  readonly workspaceRoot: string;
  readonly configPath?: string;
  readonly outputDir?: string;
}

export interface BuildPipelineResult extends ValidationPipelineResult {
  readonly artifactsDir?: string;
}

function sha256Hex(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

function canonicalJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function deriveCategoryFromPath(sourcePath: string): string {
  const parts = sourcePath.split("/").filter(Boolean);
  if (parts.length <= 1) {
    return "general";
  }
  const first = parts[0]!;
  if ((first === "docs" || first === "doc") && parts.length > 2) {
    return sanitizeCategory(parts[1]!);
  }
  return sanitizeCategory(first);
}

/**
 * Runs config loading, secure Markdown discovery, frontmatter parsing,
 * ID/URI resolution, internal link/asset validation, and deterministic
 * artifact assembly in memory without writing files.
 */
export function validateProject(
  options: BuildPipelineOptions
): ValidationPipelineResult {
  const loaded = loadConfig(options.workspaceRoot, options.configPath);
  const diagnostics: Md2McpDiagnostic[] = [...loaded.diagnostics];

  if (!loaded.config) {
    return {
      ok: false,
      config: null,
      diagnostics,
      manifest: null,
      lexicalIndex: null,
      documents: [],
      assetFiles: new Map(),
    };
  }

  let config = loaded.config;
  if (options.outputDir) {
    const resolvedOut = path.resolve(config.workspaceRoot, options.outputDir);
    const rel = path.relative(config.workspaceRoot, resolvedOut);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      diagnostics.push({
        severity: "error",
        code: "PATH_TRAVERSAL",
        message: `CLI output directory '${options.outputDir}' escapes workspace root`,
      });
      return {
        ok: false,
        config,
        diagnostics,
        manifest: null,
        lexicalIndex: null,
        documents: [],
        assetFiles: new Map(),
      };
    }
    config = {
      ...config,
      output: {
        dir: rel.replaceAll("\\", "/") || "dist/md2mcp",
        absoluteDir: resolvedOut,
      },
    };
  }

  const discovery = discoverMarkdownFiles(config);
  diagnostics.push(...discovery.diagnostics);

  const realSourceRoot = realpathSync(config.source.absoluteRoot);
  const preparedDocs: PreparedDocument[] = [];
  const docBySourcePath = new Map<string, PreparedDocument>();
  const docById = new Map<string, PreparedDocument>();

  for (const file of discovery.files) {
    const fmResult = parseFrontmatter(file.rawContent, file.relativePosixPath);
    diagnostics.push(...fmResult.diagnostics);

    const visibility =
      fmResult.frontmatter.visibility ?? config.source.defaultVisibility;
    if (visibility !== "public") {
      // Non-public documents (`internal`, `draft`) are excluded from artifacts, site, and MCP.
      continue;
    }

    const structure = extractMarkdownStructure(fmResult.body);
    if (!structure.normalizedMarkdown) {
      diagnostics.push({
        severity: config.validation.failOnEmptyDocuments ? "error" : "warning",
        code: "EMPTY_DOCUMENT",
        message: `Document has empty body content: ${file.relativePosixPath}`,
        file: file.relativePosixPath,
        line: fmResult.bodyStartLine,
      });
    }

    const id =
      fmResult.frontmatter.id ??
      deriveDocumentIdFromPath(file.relativePosixPath);
    const existingById = docById.get(id);
    if (existingById) {
      diagnostics.push({
        severity: "error",
        code: "DUPLICATE_DOCUMENT_ID",
        message: `Duplicate document ID '${id}' defined by '${file.relativePosixPath}' and '${existingById.sourcePath}'`,
        file: file.relativePosixPath,
        hint: "Set a unique frontmatter 'id' field on one of the conflicting files",
      });
      continue;
    }

    const refResult = extractReferences(
      fmResult.body,
      file.relativePosixPath,
      realSourceRoot,
      fmResult.bodyStartLine,
      config.source.allowedAssetExtensions
    );
    diagnostics.push(...refResult.diagnostics);

    const uri = buildDocumentUri(config.mcp.uriPrefix, id);
    const title =
      fmResult.frontmatter.title ??
      structure.firstH1 ??
      humanizeFilename(file.relativePosixPath);
    const description =
      fmResult.frontmatter.description ?? structure.firstParagraph ?? "";
    const category =
      fmResult.frontmatter.category ??
      deriveCategoryFromPath(file.relativePosixPath);
    const version = fmResult.frontmatter.version ?? config.project.version;
    const lang = fmResult.frontmatter.lang ?? config.project.defaultLang;
    const contentPath = `docs/${id}.json`;
    const byteLength = Buffer.byteLength(structure.normalizedMarkdown, "utf8");
    const sha256 = sha256Hex(structure.normalizedMarkdown);

    const prepared: PreparedDocument = {
      id,
      uri,
      title,
      description,
      category,
      tags: fmResult.frontmatter.tags,
      version,
      lang,
      ...(fmResult.frontmatter.order !== undefined
        ? { order: fmResult.frontmatter.order }
        : {}),
      sourcePath: file.relativePosixPath,
      contentPath,
      sha256,
      byteLength,
      wordCount: structure.wordCount,
      headings: structure.headings,
      markdown: structure.normalizedMarkdown,
      plainText: structure.plainText,
      rawReferences: refResult.references,
    };

    preparedDocs.push(prepared);
    docById.set(id, prepared);
    docBySourcePath.set(file.relativePosixPath, prepared);
  }

  // Deterministic navigation sort: order (if present) -> category -> id
  preparedDocs.sort((a, b) => {
    const orderA = a.order ?? Number.MAX_SAFE_INTEGER;
    const orderB = b.order ?? Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) {
      return orderA - orderB;
    }
    if (a.category !== b.category) {
      return a.category < b.category ? -1 : 1;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  // Resolve and validate internal links and referenced static assets
  const assetFiles = new Map<string, string>();
  const assetEntriesMap = new Map<string, AssetManifestEntry>();
  const manifestDocs: ManifestDocumentEntry[] = [];
  const resolvedLinksByDoc = new Map<string, DocumentInternalLink[]>();
  const resolvedAssetsByDoc = new Map<string, DocumentAssetReference[]>();

  for (const doc of preparedDocs) {
    const resolvedLinks: DocumentInternalLink[] = [];
    const resolvedAssets: DocumentAssetReference[] = [];

    for (const ref of doc.rawReferences) {
      if (ref.kind === "document" && ref.resolvedPath) {
        const targetDoc = docBySourcePath.get(ref.resolvedPath);
        if (!targetDoc) {
          diagnostics.push({
            severity: config.validation.failOnBrokenLinks ? "error" : "warning",
            code: "BROKEN_INTERNAL_LINK",
            message: `Broken internal Markdown link '${ref.rawTarget}' (resolved to '${ref.resolvedPath}')`,
            file: doc.sourcePath,
            line: ref.line,
            hint: "Ensure the target Markdown file exists, matches source.include, and has visibility 'public'",
          });
          continue;
        }
        resolvedLinks.push({
          rawTarget: ref.rawTarget,
          targetId: targetDoc.id,
          targetUri: targetDoc.uri,
          ...(ref.fragment ? { fragment: ref.fragment } : {}),
          line: ref.line,
        });
      } else if (ref.kind === "asset" && ref.resolvedPath) {
        const fullAssetPath = path.resolve(realSourceRoot, ref.resolvedPath);
        if (!existsSync(fullAssetPath)) {
          diagnostics.push({
            severity: config.validation.failOnBrokenLinks ? "error" : "warning",
            code: "BROKEN_ASSET_LINK",
            message: `Referenced asset not found: '${ref.rawTarget}' (resolved to '${ref.resolvedPath}')`,
            file: doc.sourcePath,
            line: ref.line,
          });
          continue;
        }

        const containment = verifyFilesystemContainment(
          realSourceRoot,
          fullAssetPath,
          config.source.allowSymlinksWithinRoot
        );
        if (!containment.ok) {
          diagnostics.push({
            severity: "error",
            code: containment.code,
            message: `Referenced asset '${ref.rawTarget}': ${containment.reason}`,
            file: doc.sourcePath,
            line: ref.line,
          });
          continue;
        }

        const assetBuffer = readFileSync(containment.realPath);
        if (assetBuffer.byteLength > config.limits.maxAssetBytes) {
          diagnostics.push({
            severity: "error",
            code: "ASSET_TOO_LARGE",
            message: `Referenced asset '${ref.resolvedPath}' exceeds maxAssetBytes (${assetBuffer.byteLength} > ${config.limits.maxAssetBytes})`,
            file: doc.sourcePath,
            line: ref.line,
          });
          continue;
        }

        const artifactAssetPath = `assets/${ref.resolvedPath}`;
        if (!assetFiles.has(artifactAssetPath)) {
          assetFiles.set(artifactAssetPath, containment.realPath);
          assetEntriesMap.set(artifactAssetPath, {
            path: artifactAssetPath,
            sha256: sha256Hex(assetBuffer),
            byteLength: assetBuffer.byteLength,
          });
        }

        resolvedAssets.push({
          rawTarget: ref.rawTarget,
          assetPath: artifactAssetPath,
          isImage: ref.isImage,
          line: ref.line,
        });
      }
    }

    resolvedLinksByDoc.set(doc.id, resolvedLinks);
    resolvedAssetsByDoc.set(doc.id, resolvedAssets);

    manifestDocs.push({
      id: doc.id,
      uri: doc.uri,
      title: doc.title,
      description: doc.description,
      category: doc.category,
      tags: doc.tags,
      version: doc.version,
      lang: doc.lang,
      ...(doc.order !== undefined ? { order: doc.order } : {}),
      sourcePath: doc.sourcePath,
      contentPath: doc.contentPath,
      sha256: doc.sha256,
      byteLength: doc.byteLength,
      wordCount: doc.wordCount,
      headings: doc.headings,
      links: resolvedLinks,
      assets: resolvedAssets,
    });
  }

  if (hasErrors(diagnostics)) {
    return {
      ok: false,
      config,
      diagnostics,
      manifest: null,
      lexicalIndex: null,
      documents: [],
      assetFiles,
    };
  }

  // Categories, tags, and prev/next navigation
  const categoryMap = new Map<string, string[]>();
  const tagMap = new Map<string, string[]>();
  let totalWords = 0;

  for (const doc of manifestDocs) {
    totalWords += doc.wordCount;
    const catList = categoryMap.get(doc.category) ?? [];
    catList.push(doc.id);
    categoryMap.set(doc.category, catList);

    for (const tag of doc.tags) {
      const tagList = tagMap.get(tag) ?? [];
      tagList.push(doc.id);
      tagMap.set(tag, tagList);
    }
  }

  const categories: CategorySummary[] = Array.from(categoryMap.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([slug, documentIds]) => ({
      slug,
      count: documentIds.length,
      documentIds,
    }));

  const tags: TagSummary[] = Array.from(tagMap.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([slug, documentIds]) => ({
      slug,
      count: documentIds.length,
      documentIds,
    }));

  const navigation: NavigationEntry[] = manifestDocs.map((doc, idx) => {
    const prev = idx > 0 ? manifestDocs[idx - 1] : undefined;
    const next =
      idx < manifestDocs.length - 1 ? manifestDocs[idx + 1] : undefined;
    return {
      id: doc.id,
      title: doc.title,
      category: doc.category,
      ...(prev ? { prevId: prev.id } : {}),
      ...(next ? { nextId: next.id } : {}),
    };
  });

  const sortedAssets = Array.from(assetEntriesMap.values()).sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0
  );

  // Deterministic content-addressed buildHash (no timestamps!)
  const hashSeed = canonicalJson({
    formatVersion: ARTIFACT_FORMAT_VERSION,
    toolVersion: TOOL_VERSION,
    project: config.project,
    site: config.site,
    mcp: config.mcp,
    documents: manifestDocs,
    assets: sortedAssets,
  });
  const buildHash = sha256Hex(hashSeed);

  const manifest: ArtifactManifest = {
    formatVersion: ARTIFACT_FORMAT_VERSION,
    toolVersion: TOOL_VERSION,
    buildHash,
    project: config.project,
    site: config.site,
    mcp: config.mcp,
    stats: {
      totalDocuments: manifestDocs.length,
      totalAssets: sortedAssets.length,
      totalWords,
    },
    categories,
    tags,
    navigation,
    documents: manifestDocs,
    assets: sortedAssets,
  };

  const lexicalInputs: LexicalBuildInputDocument[] = preparedDocs.map((doc) => ({
    id: doc.id,
    uri: doc.uri,
    title: doc.title,
    description: doc.description,
    category: doc.category,
    tags: doc.tags,
    lang: doc.lang,
    version: doc.version,
    headings: doc.headings.map((h) => h.text),
    plainText: doc.plainText,
  }));

  const lexicalIndex = buildLexicalIndex(buildHash, lexicalInputs);

  const documents: DocumentArtifact[] = preparedDocs.map((doc) => ({
    formatVersion: ARTIFACT_FORMAT_VERSION,
    buildHash,
    id: doc.id,
    uri: doc.uri,
    title: doc.title,
    description: doc.description,
    category: doc.category,
    tags: doc.tags,
    version: doc.version,
    lang: doc.lang,
    sourcePath: doc.sourcePath,
    sha256: doc.sha256,
    byteLength: doc.byteLength,
    wordCount: doc.wordCount,
    headings: doc.headings,
    links: resolvedLinksByDoc.get(doc.id) ?? [],
    assets: resolvedAssetsByDoc.get(doc.id) ?? [],
    markdown: doc.markdown,
    plainText: doc.plainText,
  }));

  return {
    ok: true,
    config,
    diagnostics,
    manifest,
    lexicalIndex,
    documents,
    assetFiles,
  };
}

/**
 * Executes validation and writes deterministic static artifacts to
 * `<output.dir>/artifacts/` (manifest.json, index.json, docs/<id>.json, assets/*).
 */
export function buildArtifacts(
  options: BuildPipelineOptions
): BuildPipelineResult {
  const result = validateProject(options);
  if (!result.ok || !result.config || !result.manifest || !result.lexicalIndex) {
    return result;
  }

  const artifactsDir = path.join(result.config.output.absoluteDir, "artifacts");
  rmSync(artifactsDir, { recursive: true, force: true });
  mkdirSync(artifactsDir, { recursive: true });

  writeFileSync(
    path.join(artifactsDir, "manifest.json"),
    canonicalJson(result.manifest),
    "utf8"
  );
  writeFileSync(
    path.join(artifactsDir, "index.json"),
    canonicalJson(result.lexicalIndex),
    "utf8"
  );

  for (const doc of result.documents) {
    const docTarget = path.join(artifactsDir, "docs", `${doc.id}.json`);
    mkdirSync(path.dirname(docTarget), { recursive: true });
    writeFileSync(docTarget, canonicalJson(doc), "utf8");
  }

  for (const [artifactAssetPath, sourceRealPath] of result.assetFiles.entries()) {
    const assetTarget = path.join(artifactsDir, artifactAssetPath);
    mkdirSync(path.dirname(assetTarget), { recursive: true });
    copyFileSync(sourceRealPath, assetTarget);
  }

  return {
    ...result,
    artifactsDir,
  };
}
