export interface SpikeDocumentMetadata {
  readonly id: string;
  readonly uri: string;
  readonly title: string;
  readonly description: string;
  readonly mimeType: "text/markdown";
  readonly version: string;
  readonly sha256: string;
}

export interface SpikeDocumentRecord extends SpikeDocumentMetadata {
  readonly content: string;
}

export interface SpikeManifestSummary {
  readonly formatVersion: string;
  readonly buildVersion: string;
  readonly documents: readonly SpikeDocumentMetadata[];
}

/**
 * Portable read-only port for reading pre-built documentation artifacts.
 * Concrete implementations may read from in-memory fixtures, Cloudflare Workers
 * Static Assets bindings, local filesystem (Node.js/container), or HTTP storage
 * without leaking platform APIs into MCP application logic.
 */
export interface ArtifactReader {
  getManifest(): Promise<SpikeManifestSummary>;
  getDocumentByUri(uri: string): Promise<SpikeDocumentRecord | null>;
  getDocumentById(id: string): Promise<SpikeDocumentRecord | null>;
}

const SAFE_DOCUMENT_ID_PATTERN = /^[a-z0-9](?:[a-z0-9/_-]{0,126}[a-z0-9])?$/i;
const SAFE_DOCUMENT_URI_PREFIX = "md2mcp://docs/";

export function isValidDocumentId(id: string): boolean {
  if (!SAFE_DOCUMENT_ID_PATTERN.test(id)) {
    return false;
  }
  if (id.includes("..") || id.includes("//") || id.includes("\\")) {
    return false;
  }
  return true;
}

export function isValidDocumentUri(uri: string): boolean {
  if (!uri.startsWith(SAFE_DOCUMENT_URI_PREFIX)) {
    return false;
  }
  const idPart = uri.slice(SAFE_DOCUMENT_URI_PREFIX.length);
  return isValidDocumentId(idPart);
}

export class InMemoryArtifactReader implements ArtifactReader {
  private readonly manifest: SpikeManifestSummary;
  private readonly byUri: ReadonlyMap<string, SpikeDocumentRecord>;
  private readonly byId: ReadonlyMap<string, SpikeDocumentRecord>;

  constructor(
    buildVersion: string,
    documents: readonly SpikeDocumentRecord[],
    formatVersion = "0.1-spike"
  ) {
    const byUri = new Map<string, SpikeDocumentRecord>();
    const byId = new Map<string, SpikeDocumentRecord>();
    const metadataList: SpikeDocumentMetadata[] = [];

    for (const doc of documents) {
      if (!isValidDocumentId(doc.id)) {
        throw new Error(`Invalid document id in artifact store: ${doc.id}`);
      }
      if (!isValidDocumentUri(doc.uri)) {
        throw new Error(`Invalid document uri in artifact store: ${doc.uri}`);
      }
      if (byId.has(doc.id)) {
        throw new Error(`Duplicate document id in artifact store: ${doc.id}`);
      }
      if (byUri.has(doc.uri)) {
        throw new Error(`Duplicate document uri in artifact store: ${doc.uri}`);
      }

      byId.set(doc.id, doc);
      byUri.set(doc.uri, doc);
      metadataList.push({
        id: doc.id,
        uri: doc.uri,
        title: doc.title,
        description: doc.description,
        mimeType: doc.mimeType,
        version: doc.version,
        sha256: doc.sha256,
      });
    }

    this.byUri = byUri;
    this.byId = byId;
    this.manifest = {
      formatVersion,
      buildVersion,
      documents: metadataList,
    };
  }

  async getManifest(): Promise<SpikeManifestSummary> {
    return this.manifest;
  }

  async getDocumentByUri(uri: string): Promise<SpikeDocumentRecord | null> {
    if (!isValidDocumentUri(uri)) {
      return null;
    }
    return this.byUri.get(uri) ?? null;
  }

  async getDocumentById(id: string): Promise<SpikeDocumentRecord | null> {
    if (!isValidDocumentId(id)) {
      return null;
    }
    return this.byId.get(id) ?? null;
  }
}
