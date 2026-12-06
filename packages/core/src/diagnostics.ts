export type DiagnosticSeverity = "error" | "warning";

export type DiagnosticCode =
  | "CONFIG_NOT_FOUND"
  | "CONFIG_PARSE_ERROR"
  | "CONFIG_SCHEMA_ERROR"
  | "PATH_TRAVERSAL"
  | "SYMLINK_REJECTED"
  | "SYMLINK_ESCAPE"
  | "BINARY_FILE_REJECTED"
  | "FILE_TOO_LARGE"
  | "MAX_DOCUMENTS_EXCEEDED"
  | "FRONTMATTER_SYNTAX_ERROR"
  | "FRONTMATTER_INVALID_TYPE"
  | "FRONTMATTER_UNSAFE_TAG"
  | "FRONTMATTER_INVALID_FIELD"
  | "INVALID_DOCUMENT_ID"
  | "DUPLICATE_DOCUMENT_ID"
  | "EMPTY_DOCUMENT"
  | "DANGEROUS_LINK_SCHEME"
  | "BROKEN_INTERNAL_LINK"
  | "BROKEN_ASSET_LINK"
  | "DISALLOWED_ASSET_EXTENSION"
  | "ASSET_TOO_LARGE"
  | "INVALID_MANIFEST";

export interface Md2McpDiagnostic {
  readonly severity: DiagnosticSeverity;
  readonly code: DiagnosticCode;
  readonly message: string;
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
  readonly hint?: string;
}

export function formatDiagnostic(diagnostic: Md2McpDiagnostic): string {
  const locationParts: string[] = [];
  if (diagnostic.file) {
    locationParts.push(diagnostic.file);
    if (diagnostic.line !== undefined) {
      locationParts.push(String(diagnostic.line));
      if (diagnostic.column !== undefined) {
        locationParts.push(String(diagnostic.column));
      }
    }
  }

  const location = locationParts.length > 0 ? `${locationParts.join(":")}: ` : "";
  const hint = diagnostic.hint ? ` (hint: ${diagnostic.hint})` : "";
  return `[${diagnostic.severity.toUpperCase()}][${diagnostic.code}] ${location}${diagnostic.message}${hint}`;
}

export function hasErrors(diagnostics: readonly Md2McpDiagnostic[]): boolean {
  return diagnostics.some((d) => d.severity === "error");
}
