export const ARTIFACT_FORMAT_VERSION = "1.0.0";
export const TOOL_VERSION = "0.1.0";

export interface DocumentHeading {
  readonly depth: 1 | 2 | 3 | 4 | 5 | 6;
  readonly text: string;
  readonly slug: string;
}

export interface DocumentInternalLink {
  readonly rawTarget: string;
  readonly targetId: string;
  readonly targetUri: string;
  readonly fragment?: string;
  readonly line: number;
}

export interface DocumentAssetReference {
  readonly rawTarget: string;
  readonly assetPath: string;
  readonly isImage: boolean;
  readonly line: number;
}

export interface ManifestDocumentEntry {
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
  readonly headings: readonly DocumentHeading[];
  readonly links: readonly DocumentInternalLink[];
  readonly assets: readonly DocumentAssetReference[];
}

export interface DocumentArtifact {
  readonly formatVersion: string;
  readonly buildHash: string;
  readonly id: string;
  readonly uri: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly tags: readonly string[];
  readonly version: string;
  readonly lang: string;
  readonly sourcePath: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly wordCount: number;
  readonly headings: readonly DocumentHeading[];
  readonly links: readonly DocumentInternalLink[];
  readonly assets: readonly DocumentAssetReference[];
  readonly markdown: string;
  readonly plainText: string;
}

export interface AssetManifestEntry {
  readonly path: string;
  readonly sha256: string;
  readonly byteLength: number;
}

export interface NavigationEntry {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly prevId?: string;
  readonly nextId?: string;
}

export interface CategorySummary {
  readonly slug: string;
  readonly count: number;
  readonly documentIds: readonly string[];
}

export interface TagSummary {
  readonly slug: string;
  readonly count: number;
  readonly documentIds: readonly string[];
}

export interface ArtifactManifest {
  readonly formatVersion: string;
  readonly toolVersion: string;
  readonly buildHash: string;
  readonly project: {
    readonly name: string;
    readonly description: string;
    readonly defaultLang: string;
    readonly version: string;
  };
  readonly site: {
    readonly basePath: string;
    readonly mcpEndpointUrl?: string;
    readonly repositoryUrl?: string;
  };
  readonly mcp: {
    readonly serverName: string;
    readonly uriPrefix: string;
  };
  readonly stats: {
    readonly totalDocuments: number;
    readonly totalAssets: number;
    readonly totalWords: number;
  };
  readonly categories: readonly CategorySummary[];
  readonly tags: readonly TagSummary[];
  readonly navigation: readonly NavigationEntry[];
  readonly documents: readonly ManifestDocumentEntry[];
  readonly assets: readonly AssetManifestEntry[];
}

/**
 * Compact lexical posting tuple: [docIndex, termFrequency, fieldMask]
 * fieldMask bitflags: 1 = body, 2 = heading, 4 = tag, 8 = title
 */
export type LexicalPosting = readonly [number, number, number];

export interface LexicalIndexDocument {
  readonly id: string;
  readonly uri: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly tags: readonly string[];
  readonly lang: string;
  readonly version: string;
  readonly tokenCount: number;
  readonly excerpt: string;
}

export interface LexicalIndex {
  readonly formatVersion: string;
  readonly buildHash: string;
  readonly totalDocuments: number;
  readonly avgDocLength: number;
  readonly documents: readonly LexicalIndexDocument[];
  readonly terms: Readonly<Record<string, readonly LexicalPosting[]>>;
}

export function isArtifactManifest(value: unknown): value is ArtifactManifest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj["formatVersion"] === "string" &&
    typeof obj["buildHash"] === "string" &&
    typeof obj["project"] === "object" &&
    obj["project"] !== null &&
    Array.isArray(obj["documents"]) &&
    Array.isArray(obj["navigation"]) &&
    Array.isArray(obj["categories"]) &&
    Array.isArray(obj["tags"])
  );
}

export function isLexicalIndex(value: unknown): value is LexicalIndex {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj["formatVersion"] === "string" &&
    typeof obj["buildHash"] === "string" &&
    typeof obj["totalDocuments"] === "number" &&
    typeof obj["avgDocLength"] === "number" &&
    Array.isArray(obj["documents"]) &&
    typeof obj["terms"] === "object" &&
    obj["terms"] !== null &&
    !Array.isArray(obj["terms"])
  );
}
