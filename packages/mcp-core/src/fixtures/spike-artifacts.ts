import {
  ARTIFACT_FORMAT_VERSION,
  TOOL_VERSION,
  buildLexicalIndex,
  type ArtifactManifest,
  type DocumentArtifact,
} from "@md2mcp/core/artifacts";
import { InMemoryArtifactReader } from "../ports/artifact-reader.js";

export const SPIKE_BUILD_HASH =
  "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";

const OVERVIEW_MD = [
  "# md2mcp Overview",
  "",
  "md2mcp turns Git-versioned Markdown documentation into:",
  "",
  "1. A static navigable site for humans.",
  "2. Versioned manifests and lexical indices for deterministic discovery.",
  "3. A portable, read-only remote MCP endpoint for AI agents.",
  "",
  "Markdown in Git remains the single source of truth.",
].join("\n");

const TRANSPORT_MD = [
  "# MCP Streamable HTTP Transport",
  "",
  "This documentation explains MCP over stateless Streamable HTTP using the official TypeScript SDK.",
  "",
  "- Single endpoint: `/mcp`",
  "- Supported method: `POST` (JSON-RPC 2.0 request/response)",
  "- Server-initiated SSE (`GET /mcp`): returns `405 Method Not Allowed` in stateless mode",
  "- Runtime portability: core depends only on Web Standard `Request` and `Response`",
].join("\n");

export const DEFAULT_FIXTURE_DOCUMENTS: readonly DocumentArtifact[] = [
  {
    formatVersion: ARTIFACT_FORMAT_VERSION,
    buildHash: SPIKE_BUILD_HASH,
    id: "overview",
    uri: "md2mcp://docs/overview",
    title: "md2mcp Overview",
    description:
      "Product overview explaining how md2mcp publishes Markdown documentation for humans and AI agents.",
    category: "overview",
    tags: ["getting-started", "overview"],
    version: "1.0.0",
    lang: "en",
    sourcePath: "README.md",
    sha256:
      "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    byteLength: OVERVIEW_MD.length,
    wordCount: 40,
    headings: [{ depth: 1, text: "md2mcp Overview", slug: "md2mcp-overview" }],
    links: [
      {
        rawTarget: "./guides/transport.md",
        targetId: "guides/transport",
        targetUri: "md2mcp://docs/guides/transport",
        line: 5,
      },
    ],
    assets: [],
    markdown: OVERVIEW_MD,
    plainText: OVERVIEW_MD.replace(/[#`*]/g, ""),
  },
  {
    formatVersion: ARTIFACT_FORMAT_VERSION,
    buildHash: SPIKE_BUILD_HASH,
    id: "guides/transport",
    uri: "md2mcp://docs/guides/transport",
    title: "MCP Streamable HTTP Transport Guide",
    description:
      "Reference notes for the stateless Streamable HTTP MCP transport.",
    category: "guides",
    tags: ["mcp", "transport"],
    version: "1.0.0",
    lang: "en",
    sourcePath: "docs/guides/transport.md",
    sha256:
      "4b227777d4dd1fc61c6f884f48641d02b4d121d3fd328cb08b5531fcacdabf8a",
    byteLength: TRANSPORT_MD.length,
    wordCount: 42,
    headings: [
      {
        depth: 1,
        text: "MCP Streamable HTTP Transport",
        slug: "mcp-streamable-http-transport",
      },
    ],
    links: [],
    assets: [],
    markdown: TRANSPORT_MD,
    plainText: TRANSPORT_MD.replace(/[#`*]/g, ""),
  },
];

export const DEFAULT_FIXTURE_MANIFEST: ArtifactManifest = {
  formatVersion: ARTIFACT_FORMAT_VERSION,
  toolVersion: TOOL_VERSION,
  buildHash: SPIKE_BUILD_HASH,
  project: {
    name: "md2mcp Fixture Docs",
    description: "Built-in fixture documentation for tests and local dev.",
    defaultLang: "en",
    version: "1.0.0",
  },
  site: {
    basePath: "/",
  },
  mcp: {
    serverName: "md2mcp-docs",
    uriPrefix: "md2mcp://docs/",
  },
  stats: {
    totalDocuments: DEFAULT_FIXTURE_DOCUMENTS.length,
    totalAssets: 0,
    totalWords: 82,
  },
  categories: [
    { slug: "guides", count: 1, documentIds: ["guides/transport"] },
    { slug: "overview", count: 1, documentIds: ["overview"] },
  ],
  tags: [
    { slug: "getting-started", count: 1, documentIds: ["overview"] },
    { slug: "mcp", count: 1, documentIds: ["guides/transport"] },
    { slug: "overview", count: 1, documentIds: ["overview"] },
    { slug: "transport", count: 1, documentIds: ["guides/transport"] },
  ],
  navigation: [
    {
      id: "overview",
      title: "md2mcp Overview",
      category: "overview",
      nextId: "guides/transport",
    },
    {
      id: "guides/transport",
      title: "MCP Streamable HTTP Transport Guide",
      category: "guides",
      prevId: "overview",
    },
  ],
  documents: DEFAULT_FIXTURE_DOCUMENTS.map((d) => ({
    id: d.id,
    uri: d.uri,
    title: d.title,
    description: d.description,
    category: d.category,
    tags: d.tags,
    version: d.version,
    lang: d.lang,
    sourcePath: d.sourcePath,
    contentPath: `docs/${d.id}.json`,
    sha256: d.sha256,
    byteLength: d.byteLength,
    wordCount: d.wordCount,
    headings: d.headings,
    links: d.links,
    assets: d.assets,
  })),
  assets: [],
};

export function createFixtureArtifactReader(): InMemoryArtifactReader {
  const index = buildLexicalIndex(
    SPIKE_BUILD_HASH,
    DEFAULT_FIXTURE_DOCUMENTS.map((d) => ({
      id: d.id,
      uri: d.uri,
      title: d.title,
      description: d.description,
      category: d.category,
      tags: d.tags,
      lang: d.lang,
      version: d.version,
      headings: d.headings.map((h) => h.text),
      plainText: d.plainText,
    }))
  );
  return new InMemoryArtifactReader(
    DEFAULT_FIXTURE_MANIFEST,
    index,
    DEFAULT_FIXTURE_DOCUMENTS
  );
}
