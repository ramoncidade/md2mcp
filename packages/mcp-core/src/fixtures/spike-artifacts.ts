import {
  InMemoryArtifactReader,
  type SpikeDocumentRecord,
} from "../ports/artifact-reader.js";

export const SPIKE_BUILD_VERSION = "0.1.0-spike";

export const SPIKE_DOCUMENTS: readonly SpikeDocumentRecord[] = [
  {
    id: "overview",
    uri: "md2mcp://docs/overview",
    title: "md2mcp Overview",
    description:
      "Product overview explaining how md2mcp publishes Markdown documentation for humans and AI agents.",
    mimeType: "text/markdown",
    version: "1.0.0",
    sha256:
      "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    content: [
      "# md2mcp Overview",
      "",
      "md2mcp turns Git-versioned Markdown documentation into:",
      "",
      "1. A static navigable site for humans.",
      "2. Versioned manifests and lexical indices for deterministic discovery.",
      "3. A portable, read-only remote MCP endpoint for AI agents.",
      "",
      "Markdown in Git remains the single source of truth.",
    ].join("\n"),
  },
  {
    id: "guides/transport",
    uri: "md2mcp://docs/guides/transport",
    title: "MCP Streamable HTTP Transport Guide",
    description:
      "Reference notes for the stateless Streamable HTTP MCP transport validated in Issue #2.",
    mimeType: "text/markdown",
    version: "1.0.0",
    sha256:
      "4b227777d4dd1fc61c6f884f48641d02b4d121d3fd328cb08b5531fcacdabf8a",
    content: [
      "# MCP Streamable HTTP Transport",
      "",
      "This spike validates MCP over stateless Streamable HTTP using the official TypeScript SDK.",
      "",
      "- Single endpoint: `/mcp`",
      "- Supported method: `POST` (JSON-RPC 2.0 request/response)",
      "- Server-initiated SSE (`GET /mcp`): returns `405 Method Not Allowed` in stateless mode",
      "- Runtime portability: core depends only on Web Standard `Request` and `Response`",
    ].join("\n"),
  },
];

export function createSpikeArtifactReader(): InMemoryArtifactReader {
  return new InMemoryArtifactReader(SPIKE_BUILD_VERSION, SPIKE_DOCUMENTS);
}
