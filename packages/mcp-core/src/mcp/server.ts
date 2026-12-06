import {
  searchLexicalIndex,
  type ArtifactManifest,
  type ManifestDocumentEntry,
} from "@md2mcp/core/artifacts";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import * as z from "zod/v4";
import {
  isValidDocumentId,
  isValidDocumentUri,
  type ArtifactReader,
} from "../ports/artifact-reader.js";

export interface McpDocsServerOptions {
  readonly name?: string;
  readonly version?: string;
  readonly maxToolInputElements?: number;
  readonly maxDocumentResponseChars?: number;
}

export const CATALOG_RESOURCE_URI = "md2mcp://catalog";
const DEFAULT_SERVER_VERSION = "0.1.0";
const DEFAULT_MAX_TOOL_INPUT_ELEMENTS = 32;
const DEFAULT_MAX_RESPONSE_CHARS = 100_000;
const MAX_QUERY_LENGTH = 200;

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const listDocumentsSchema = {
  category: z.string().min(1).max(64).optional(),
  tag: z.string().min(1).max(64).optional(),
  lang: z.string().min(2).max(16).optional(),
  limit: z.number().int().min(1).max(50).optional(),
  offset: z.number().int().min(0).max(10_000).optional(),
};

const getDocumentSchema = {
  id: z.string().min(1).max(128).optional(),
  uri: z.string().min(1).max(256).optional(),
  maxChars: z.number().int().min(256).max(200_000).optional(),
};

const searchDocumentsSchema = {
  query: z
    .string()
    .trim()
    .min(1, "Query must not be empty")
    .max(MAX_QUERY_LENGTH, `Query exceeds maximum length of ${MAX_QUERY_LENGTH} characters`),
  category: z.string().min(1).max(64).optional(),
  tag: z.string().min(1).max(64).optional(),
  lang: z.string().min(2).max(16).optional(),
  limit: z.number().int().min(1).max(25).optional(),
  offset: z.number().int().min(0).max(500).optional(),
};

const getDocumentMetadataSchema = {
  id: z.string().min(1).max(128).optional(),
  uri: z.string().min(1).max(256).optional(),
};

function toolError(message: string) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: message }],
  };
}

function findManifestEntry(
  manifest: ArtifactManifest,
  id?: string,
  uri?: string
): { readonly entry: ManifestDocumentEntry | null; readonly error?: string } {
  if (!id && !uri) {
    return { entry: null, error: "Provide either 'id' or 'uri'." };
  }
  if (id && uri) {
    return {
      entry: null,
      error: "Provide either 'id' or 'uri', not both simultaneously.",
    };
  }

  if (id) {
    if (!isValidDocumentId(id)) {
      return {
        entry: null,
        error:
          "Invalid document id format. Path traversal and special characters are not allowed.",
      };
    }
    const found = manifest.documents.find((d) => d.id === id) ?? null;
    return found
      ? { entry: found }
      : { entry: null, error: `Document not found: ${id}` };
  }

  if (uri) {
    if (!isValidDocumentUri(uri, manifest.mcp.uriPrefix)) {
      return {
        entry: null,
        error: `Invalid document URI. Expected prefix '${manifest.mcp.uriPrefix}' with a valid document ID.`,
      };
    }
    const found = manifest.documents.find((d) => d.uri === uri) ?? null;
    return found
      ? { entry: found }
      : { entry: null, error: `Document URI not found in manifest: ${uri}` };
  }

  return { entry: null, error: "Document not found." };
}

/**
 * Builds the portable, read-only MCP documentation server backed strictly by
 * an `ArtifactReader`. Contains zero platform-specific APIs.
 */
export async function createMcpDocsServer(
  reader: ArtifactReader,
  options: McpDocsServerOptions = {}
): Promise<{ readonly server: McpServer; readonly manifest: ArtifactManifest }> {
  const manifest = await reader.getManifest();
  const maxDefaultChars =
    options.maxDocumentResponseChars ?? DEFAULT_MAX_RESPONSE_CHARS;

  const server = new McpServer(
    {
      name: options.name ?? manifest.mcp.serverName,
      version: options.version ?? manifest.project.version ?? DEFAULT_SERVER_VERSION,
    },
    {
      maxToolInputElements:
        options.maxToolInputElements ?? DEFAULT_MAX_TOOL_INPUT_ELEMENTS,
    }
  );

  // 1. Catalog Resource (md2mcp://catalog)
  server.registerResource(
    "catalog",
    CATALOG_RESOURCE_URI,
    {
      title: `${manifest.project.name} Catalog`,
      description:
        "Published documentation catalog, categories, tags, and manifest metadata.",
      mimeType: "application/json",
    },
    async () => ({
      contents: [
        {
          uri: CATALOG_RESOURCE_URI,
          mimeType: "application/json",
          text: JSON.stringify(
            {
              formatVersion: manifest.formatVersion,
              buildHash: manifest.buildHash,
              project: manifest.project,
              stats: manifest.stats,
              categories: manifest.categories,
              tags: manifest.tags,
              documents: manifest.documents.map((d) => ({
                id: d.id,
                uri: d.uri,
                title: d.title,
                description: d.description,
                category: d.category,
                tags: d.tags,
                version: d.version,
                lang: d.lang,
              })),
            },
            null,
            2
          ),
        },
      ],
    })
  );

  // 2. Document Resources (strictly allowlisted from manifest)
  for (const docMeta of manifest.documents) {
    server.registerResource(
      docMeta.id,
      docMeta.uri,
      {
        title: docMeta.title,
        description: docMeta.description || docMeta.title,
        mimeType: "text/markdown",
      },
      async (uri) => {
        const record = await reader.getDocumentByUri(uri.href);
        if (!record) {
          throw new McpError(
            ErrorCode.InvalidParams,
            `Resource not found in manifest: ${uri.href}`
          );
        }
        return {
          contents: [
            {
              uri: record.uri,
              mimeType: "text/markdown",
              text: record.markdown,
            },
          ],
        };
      }
    );
  }

  // 3. Tool: list_documents
  server.registerTool(
    "list_documents",
    {
      title: "List Documents",
      description:
        "List published documentation entries with optional category, tag, language filters and pagination.",
      inputSchema: listDocumentsSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ category, tag, lang, limit, offset }) => {
      const safeLimit = limit ?? 20;
      const safeOffset = offset ?? 0;

      const filtered = manifest.documents.filter((doc) => {
        if (category && doc.category !== category) return false;
        if (tag && !doc.tags.includes(tag)) return false;
        if (lang && doc.lang !== lang) return false;
        return true;
      });

      const page = filtered.slice(safeOffset, safeOffset + safeLimit).map((d) => ({
        id: d.id,
        uri: d.uri,
        title: d.title,
        description: d.description,
        category: d.category,
        tags: d.tags,
        version: d.version,
        lang: d.lang,
        wordCount: d.wordCount,
      }));

      const payload = {
        buildHash: manifest.buildHash,
        total: filtered.length,
        limit: safeLimit,
        offset: safeOffset,
        hasMore: safeOffset + page.length < filtered.length,
        documents: page,
      };

      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    }
  );

  // 4. Tool: get_document
  server.registerTool(
    "get_document",
    {
      title: "Get Document",
      description:
        "Retrieve normalized Markdown content and metadata for a published document by stable 'id' or Resource 'uri'.",
      inputSchema: getDocumentSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ id, uri, maxChars }) => {
      const lookup = findManifestEntry(manifest, id, uri);
      if (!lookup.entry) {
        return toolError(lookup.error ?? "Document not found.");
      }

      const record = await reader.getDocumentById(lookup.entry.id);
      if (!record) {
        return toolError(`Document content unavailable: ${lookup.entry.id}`);
      }

      const limitChars = Math.min(maxChars ?? maxDefaultChars, maxDefaultChars);
      const totalChars = record.markdown.length;
      const truncated = totalChars > limitChars;
      const bodyText = truncated
        ? `${record.markdown.slice(0, limitChars)}\n\n[Truncated at ${limitChars} of ${totalChars} characters]`
        : record.markdown;

      return {
        content: [{ type: "text", text: bodyText }],
        structuredContent: {
          id: record.id,
          uri: record.uri,
          title: record.title,
          description: record.description,
          category: record.category,
          tags: record.tags,
          version: record.version,
          lang: record.lang,
          sha256: record.sha256,
          wordCount: record.wordCount,
          totalChars,
          truncated,
        },
      };
    }
  );

  // 5. Tool: search_documents
  server.registerTool(
    "search_documents",
    {
      title: "Search Documents",
      description:
        "Perform deterministic lexical search across published documentation using the pre-built static index.",
      inputSchema: searchDocumentsSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ query, category, tag, lang, limit, offset }) => {
      const index = await reader.getLexicalIndex();
      const result = searchLexicalIndex(index, query, {
        ...(category ? { category } : {}),
        ...(tag ? { tag } : {}),
        ...(lang ? { lang } : {}),
        limit: limit ?? 10,
        offset: offset ?? 0,
      });

      const payload = {
        buildHash: index.buildHash,
        ...result,
      };

      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    }
  );

  // 6. Tool: get_document_metadata
  server.registerTool(
    "get_document_metadata",
    {
      title: "Get Document Metadata",
      description:
        "Retrieve metadata, headings outline, internal links, and integrity hash for a document without downloading the full Markdown body.",
      inputSchema: getDocumentMetadataSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ id, uri }) => {
      const lookup = findManifestEntry(manifest, id, uri);
      if (!lookup.entry) {
        return toolError(lookup.error ?? "Document not found.");
      }

      const d = lookup.entry;
      const payload = {
        buildHash: manifest.buildHash,
        id: d.id,
        uri: d.uri,
        title: d.title,
        description: d.description,
        category: d.category,
        tags: d.tags,
        version: d.version,
        lang: d.lang,
        sourcePath: d.sourcePath,
        sha256: d.sha256,
        byteLength: d.byteLength,
        wordCount: d.wordCount,
        headings: d.headings,
        links: d.links,
        assets: d.assets,
      };

      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    }
  );

  return { server, manifest };
}
