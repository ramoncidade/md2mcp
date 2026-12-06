import {
  isArtifactManifest,
  isLexicalIndex,
  type ArtifactManifest,
  type DocumentArtifact,
  type LexicalIndex,
} from "@md2mcp/core/artifacts";

export class ArtifactStoreError extends Error {
  readonly code: "MANIFEST_UNAVAILABLE" | "MANIFEST_CORRUPT" | "INDEX_CORRUPT";

  constructor(
    code: "MANIFEST_UNAVAILABLE" | "MANIFEST_CORRUPT" | "INDEX_CORRUPT",
    message: string
  ) {
    super(message);
    this.name = "ArtifactStoreError";
    this.code = code;
  }
}

/**
 * Portable read-only port for loading pre-built documentation artifacts.
 * Runtime adapters implement this interface (Cloudflare Workers ASSETS binding,
 * Node.js filesystem, in-memory store for tests) without leaking platform APIs
 * into MCP Tools or Resources.
 */
export interface ArtifactReader {
  getManifest(): Promise<ArtifactManifest>;
  getLexicalIndex(): Promise<LexicalIndex>;
  getDocumentById(id: string): Promise<DocumentArtifact | null>;
  getDocumentByUri(uri: string): Promise<DocumentArtifact | null>;
}

const SAFE_DOCUMENT_ID_PATTERN = /^[a-z0-9](?:[a-z0-9/_-]{0,126}[a-z0-9])?$/i;

export function isValidDocumentId(id: string): boolean {
  if (!SAFE_DOCUMENT_ID_PATTERN.test(id)) {
    return false;
  }
  if (id.includes("..") || id.includes("//") || id.includes("\\")) {
    return false;
  }
  return true;
}

export function isValidDocumentUri(
  uri: string,
  expectedPrefix = "md2mcp://docs/"
): boolean {
  if (!uri.startsWith(expectedPrefix)) {
    return false;
  }
  const idPart = uri.slice(expectedPrefix.length);
  return isValidDocumentId(idPart);
}

export class InMemoryArtifactReader implements ArtifactReader {
  private readonly manifest: ArtifactManifest;
  private readonly lexicalIndex: LexicalIndex;
  private readonly byId: ReadonlyMap<string, DocumentArtifact>;
  private readonly byUri: ReadonlyMap<string, DocumentArtifact>;

  constructor(
    manifest: ArtifactManifest,
    lexicalIndex: LexicalIndex,
    documents: readonly DocumentArtifact[]
  ) {
    if (!isArtifactManifest(manifest)) {
      throw new ArtifactStoreError(
        "MANIFEST_CORRUPT",
        "Invalid artifact manifest object"
      );
    }
    if (!isLexicalIndex(lexicalIndex)) {
      throw new ArtifactStoreError(
        "INDEX_CORRUPT",
        "Invalid lexical index object"
      );
    }

    const byId = new Map<string, DocumentArtifact>();
    const byUri = new Map<string, DocumentArtifact>();

    for (const doc of documents) {
      if (!isValidDocumentId(doc.id)) {
        throw new Error(`Invalid document id in artifact store: ${doc.id}`);
      }
      if (byId.has(doc.id)) {
        throw new Error(`Duplicate document id in artifact store: ${doc.id}`);
      }
      if (byUri.has(doc.uri)) {
        throw new Error(`Duplicate document uri in artifact store: ${doc.uri}`);
      }
      byId.set(doc.id, doc);
      byUri.set(doc.uri, doc);
    }

    this.manifest = manifest;
    this.lexicalIndex = lexicalIndex;
    this.byId = byId;
    this.byUri = byUri;
  }

  async getManifest(): Promise<ArtifactManifest> {
    return this.manifest;
  }

  async getLexicalIndex(): Promise<LexicalIndex> {
    return this.lexicalIndex;
  }

  async getDocumentById(id: string): Promise<DocumentArtifact | null> {
    if (!isValidDocumentId(id)) {
      return null;
    }
    return this.byId.get(id) ?? null;
  }

  async getDocumentByUri(uri: string): Promise<DocumentArtifact | null> {
    if (!isValidDocumentUri(uri, this.manifest.mcp.uriPrefix)) {
      return null;
    }
    return this.byUri.get(uri) ?? null;
  }
}
