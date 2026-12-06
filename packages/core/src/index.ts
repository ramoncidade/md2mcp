export {
  formatDiagnostic,
  hasErrors,
  type DiagnosticCode,
  type DiagnosticSeverity,
  type Md2McpDiagnostic,
} from "./diagnostics.js";
export {
  DEFAULT_ALLOWED_ASSET_EXTENSIONS,
  DEFAULT_SECURITY_EXCLUDES,
  RawConfigSchema,
  VisibilitySchema,
  type DocumentVisibility,
  type ResolvedMd2McpConfig,
} from "./config/schema.js";
export {
  loadConfig,
  validateConfigAgainstJsonSchema,
  type LoadConfigResult,
} from "./config/loader.js";
export {
  globToRegExp,
  isLikelyBinary,
  matchesAnyGlob,
  resolveContainedPath,
  toPosixRelativePath,
  verifyFilesystemContainment,
} from "./security/paths.js";
export {
  buildDocumentUri,
  deriveDocumentIdFromPath,
  humanizeFilename,
  isValidStableDocumentId,
  normalizeExplicitDocumentId,
  sanitizeCategory,
  sanitizeMetadataText,
  sanitizeTag,
} from "./ingestion/ids.js";
export {
  parseFrontmatter,
  type FrontmatterExtractionResult,
  type ParsedFrontmatter,
} from "./ingestion/frontmatter.js";
export {
  extractReferences,
  type ExtractedReference,
  type ReferenceExtractionResult,
  type ReferenceKind,
} from "./ingestion/references.js";
export {
  discoverMarkdownFiles,
  type DiscoveredFile,
  type DiscoveryResult,
} from "./ingestion/discover.js";
export * from "./artifacts/index.js";
export {
  extractMarkdownStructure,
  type ExtractedMarkdownStructure,
} from "./build/markdown.js";
export {
  buildArtifacts,
  validateProject,
  type BuildPipelineOptions,
  type BuildPipelineResult,
  type PreparedDocument,
  type ValidationPipelineResult,
} from "./build/pipeline.js";
