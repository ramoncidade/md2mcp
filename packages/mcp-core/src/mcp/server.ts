import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import * as z from "zod/v4";
import {
  isValidDocumentId,
  type ArtifactReader,
} from "../ports/artifact-reader.js";

export interface SpikeMcpServerOptions {
  readonly name?: string;
  readonly version?: string;
  readonly maxToolInputElements?: number;
}

const DEFAULT_SERVER_NAME = "md2mcp-spike";
const DEFAULT_SERVER_VERSION = "0.1.0";
const DEFAULT_MAX_TOOL_INPUT_ELEMENTS = 32;

const getDocumentInputSchema = {
  id: z
    .string()
    .min(1, "Document id must not be empty")
    .max(128, "Document id exceeds maximum length of 128 characters")
    .describe("Stable document identifier from the published manifest."),
};

/**
 * Builds a portable, read-only MCP server instance backed strictly by an ArtifactReader.
 * No Cloudflare Workers APIs, filesystem calls, or external network requests exist here.
 */
export async function createSpikeMcpServer(
  reader: ArtifactReader,
  options: SpikeMcpServerOptions = {}
): Promise<McpServer> {
  const server = new McpServer(
    {
      name: options.name ?? DEFAULT_SERVER_NAME,
      version: options.version ?? DEFAULT_SERVER_VERSION,
    },
    {
      maxToolInputElements:
        options.maxToolInputElements ?? DEFAULT_MAX_TOOL_INPUT_ELEMENTS,
    }
  );

  const manifest = await reader.getManifest();

  for (const docMeta of manifest.documents) {
    server.registerResource(
      docMeta.id,
      docMeta.uri,
      {
        title: docMeta.title,
        description: docMeta.description,
        mimeType: docMeta.mimeType,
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
              mimeType: record.mimeType,
              text: record.content,
            },
          ],
        };
      }
    );
  }

  server.registerTool(
    "get_document",
    {
      title: "Get Document",
      description:
        "Retrieve a published Markdown document and its metadata by stable document ID.",
      inputSchema: getDocumentInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      if (!isValidDocumentId(id)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Invalid document id format. Path traversal and special characters are not allowed.",
            },
          ],
        };
      }

      const record = await reader.getDocumentById(id);
      if (!record) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Document not found: ${id}`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: record.content,
          },
        ],
        structuredContent: {
          id: record.id,
          uri: record.uri,
          title: record.title,
          description: record.description,
          version: record.version,
          sha256: record.sha256,
          mimeType: record.mimeType,
        },
      };
    }
  );

  return server;
}
