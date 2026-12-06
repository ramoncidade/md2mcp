import {
  isArtifactManifest,
  isLexicalIndex,
  type ArtifactManifest,
  type DocumentArtifact,
  type LexicalIndex,
} from "@md2mcp/core/artifacts";
import {
  ArtifactStoreError,
  isValidDocumentId,
  isValidDocumentUri,
  type ArtifactReader,
} from "@md2mcp/mcp-core";

export interface AssetsFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

const INTERNAL_ASSETS_ORIGIN = "https://assets.md2mcp.internal";

/**
 * Cloudflare Workers `ArtifactReader` backed strictly by the atomic Workers
 * Static Assets binding (`env.ASSETS`).
 *
 * Security & performance guarantees:
 * - Zero external network fetches (reads only from the bound static assets).
 * - Zero filesystem access.
 * - Never concatenates user input into URLs: resolves `contentPath` exclusively
 *   from the validated `manifest.json` allowlist.
 * - Memoizes parsed manifest, lexical index, and documents within the Worker
 *   isolate to remain comfortably below Cloudflare Workers Free's 10 ms CPU limit.
 */
export class CloudflareAssetsArtifactReader implements ArtifactReader {
  private readonly assets: AssetsFetcher;
  private cachedManifest: ArtifactManifest | undefined;
  private cachedIndex: LexicalIndex | undefined;
  private readonly cachedDocuments = new Map<string, DocumentArtifact>();

  constructor(assets: AssetsFetcher) {
    this.assets = assets;
  }

  private async fetchJsonAsset(assetPath: string): Promise<unknown> {
    const cleanPath = assetPath.replace(/^\/+/, "");
    const response = await this.assets.fetch(
      new Request(`${INTERNAL_ASSETS_ORIGIN}/${cleanPath}`, { method: "GET" })
    );
    if (!response.ok) {
      throw new ArtifactStoreError(
        "MANIFEST_UNAVAILABLE",
        `Required static artifact missing: ${cleanPath} (status ${response.status})`
      );
    }
    try {
      return await response.json();
    } catch {
      throw new ArtifactStoreError(
        "MANIFEST_CORRUPT",
        `Failed to parse JSON static artifact: ${cleanPath}`
      );
    }
  }

  async getManifest(): Promise<ArtifactManifest> {
    if (this.cachedManifest) {
      return this.cachedManifest;
    }

    const raw = await this.fetchJsonAsset("manifest.json");
    if (!isArtifactManifest(raw)) {
      throw new ArtifactStoreError(
        "MANIFEST_CORRUPT",
        "Bound manifest.json failed structural validation"
      );
    }

    this.cachedManifest = raw;
    return raw;
  }

  async getLexicalIndex(): Promise<LexicalIndex> {
    if (this.cachedIndex) {
      return this.cachedIndex;
    }

    const raw = await this.fetchJsonAsset("index.json");
    if (!isLexicalIndex(raw)) {
      throw new ArtifactStoreError(
        "INDEX_CORRUPT",
        "Bound index.json failed structural validation"
      );
    }

    this.cachedIndex = raw;
    return raw;
  }

  async getDocumentById(id: string): Promise<DocumentArtifact | null> {
    if (!isValidDocumentId(id)) {
      return null;
    }

    const manifest = await this.getManifest();
    const entry = manifest.documents.find((d) => d.id === id);
    if (!entry) {
      return null;
    }

    const cached = this.cachedDocuments.get(entry.id);
    if (cached) {
      return cached;
    }

    const raw = await this.fetchJsonAsset(entry.contentPath);
    if (
      typeof raw !== "object" ||
      raw === null ||
      (raw as Record<string, unknown>)["id"] !== entry.id ||
      typeof (raw as Record<string, unknown>)["markdown"] !== "string"
    ) {
      throw new ArtifactStoreError(
        "MANIFEST_CORRUPT",
        `Corrupted document artifact for id '${entry.id}'`
      );
    }

    const doc = raw as DocumentArtifact;
    this.cachedDocuments.set(entry.id, doc);
    return doc;
  }

  async getDocumentByUri(uri: string): Promise<DocumentArtifact | null> {
    const manifest = await this.getManifest();
    if (!isValidDocumentUri(uri, manifest.mcp.uriPrefix)) {
      return null;
    }
    const entry = manifest.documents.find((d) => d.uri === uri);
    if (!entry) {
      return null;
    }
    return this.getDocumentById(entry.id);
  }
}
