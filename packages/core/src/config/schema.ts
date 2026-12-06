import * as z from "zod/v4";

export const DEFAULT_SECURITY_EXCLUDES: readonly string[] = [
  ".git/**",
  "**/.git/**",
  "**/.*",
  ".*/**",
  "**/node_modules/**",
  "node_modules/**",
  "dist/**",
  "**/dist/**",
  "build/**",
  "**/build/**",
  ".wrangler/**",
  "**/.wrangler/**",
  "**/*.env",
  "**/*.env.*",
  "**/*.pem",
  "**/*.key",
  "**/*.p12",
  "**/secrets/**",
  "secrets/**",
];

export const DEFAULT_ALLOWED_ASSET_EXTENSIONS: readonly string[] = [
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".pdf",
  ".txt",
  ".json",
  ".yaml",
  ".yml",
];

export const VisibilitySchema = z.enum(["public", "internal", "draft"]);
export type DocumentVisibility = z.infer<typeof VisibilitySchema>;

const RelativeGlobSchema = z
  .string()
  .min(1)
  .max(256)
  .refine((val) => !val.includes("\0") && !val.startsWith("/") && !val.includes(".."), {
    message: "Glob pattern must be relative and must not contain '..' or NUL bytes",
  });

export const RawConfigSchema = z
  .object({
    version: z.literal(1).default(1),
    project: z
      .object({
        name: z.string().min(1).max(120).optional(),
        description: z.string().max(500).optional(),
        defaultLang: z
          .string()
          .regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/)
          .default("en"),
        version: z.string().max(64).default("1.0.0"),
      })
      .strict()
      .default({ defaultLang: "en", version: "1.0.0" }),
    source: z
      .object({
        root: z.string().min(1).max(256).default("."),
        include: z.array(RelativeGlobSchema).min(1).max(100).default(["**/*.md"]),
        exclude: z.array(RelativeGlobSchema).max(200).default([]),
        allowSymlinksWithinRoot: z.boolean().default(false),
        defaultVisibility: VisibilitySchema.default("public"),
        allowedAssetExtensions: z
          .array(z.string().regex(/^\.[a-z0-9]{1,10}$/))
          .max(50)
          .default([...DEFAULT_ALLOWED_ASSET_EXTENSIONS]),
      })
      .strict()
      .default({
        root: ".",
        include: ["**/*.md"],
        exclude: [],
        allowSymlinksWithinRoot: false,
        defaultVisibility: "public",
        allowedAssetExtensions: [...DEFAULT_ALLOWED_ASSET_EXTENSIONS],
      }),
    output: z
      .object({
        dir: z.string().min(1).max(256).default("dist/md2mcp"),
      })
      .strict()
      .default({ dir: "dist/md2mcp" }),
    site: z
      .object({
        basePath: z
          .string()
          .regex(/^\/(?:[a-zA-Z0-9._-]+\/)*$/)
          .default("/"),
        mcpEndpointUrl: z.string().url().max(512).optional(),
        repositoryUrl: z.string().url().max(512).optional(),
      })
      .strict()
      .default({ basePath: "/" }),
    mcp: z
      .object({
        serverName: z
          .string()
          .min(1)
          .max(100)
          .regex(/^[a-z0-9][a-z0-9._-]*$/)
          .default("md2mcp-docs"),
        uriPrefix: z
          .string()
          .regex(/^[a-z][a-z0-9+.-]*:\/\/[a-z0-9._-]+\/(?:[a-z0-9._-]+\/)*$/)
          .default("md2mcp://docs/"),
      })
      .strict()
      .default({ serverName: "md2mcp-docs", uriPrefix: "md2mcp://docs/" }),
    limits: z
      .object({
        maxDocumentBytes: z.number().int().min(1024).max(5_242_880).default(524_288),
        maxAssetBytes: z.number().int().min(1024).max(26_214_400).default(2_097_152),
        maxDocuments: z.number().int().min(1).max(20_000).default(2000),
      })
      .strict()
      .default({
        maxDocumentBytes: 524_288,
        maxAssetBytes: 2_097_152,
        maxDocuments: 2000,
      }),
    validation: z
      .object({
        failOnBrokenLinks: z.boolean().default(true),
        failOnEmptyDocuments: z.boolean().default(false),
      })
      .strict()
      .default({
        failOnBrokenLinks: true,
        failOnEmptyDocuments: false,
      }),
  })
  .strict();

export interface ResolvedMd2McpConfig {
  readonly version: 1;
  readonly workspaceRoot: string;
  readonly configPath?: string;
  readonly project: {
    readonly name: string;
    readonly description: string;
    readonly defaultLang: string;
    readonly version: string;
  };
  readonly source: {
    readonly root: string;
    readonly absoluteRoot: string;
    readonly include: readonly string[];
    readonly exclude: readonly string[];
    readonly effectiveExclude: readonly string[];
    readonly allowSymlinksWithinRoot: boolean;
    readonly defaultVisibility: DocumentVisibility;
    readonly allowedAssetExtensions: readonly string[];
  };
  readonly output: {
    readonly dir: string;
    readonly absoluteDir: string;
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
  readonly limits: {
    readonly maxDocumentBytes: number;
    readonly maxAssetBytes: number;
    readonly maxDocuments: number;
  };
  readonly validation: {
    readonly failOnBrokenLinks: boolean;
    readonly failOnEmptyDocuments: boolean;
  };
}
