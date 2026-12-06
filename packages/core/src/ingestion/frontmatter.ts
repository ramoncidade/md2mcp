import { parseDocument } from "yaml";
import type { DocumentVisibility } from "../config/schema.js";
import type { Md2McpDiagnostic } from "../diagnostics.js";
import {
  normalizeExplicitDocumentId,
  sanitizeCategory,
  sanitizeMetadataText,
  sanitizeTag,
} from "./ids.js";

export interface ParsedFrontmatter {
  readonly id?: string;
  readonly title?: string;
  readonly description?: string;
  readonly category?: string;
  readonly tags: readonly string[];
  readonly version?: string;
  readonly lang?: string;
  readonly visibility?: DocumentVisibility;
  readonly order?: number;
}

export interface FrontmatterExtractionResult {
  readonly frontmatter: ParsedFrontmatter;
  readonly body: string;
  readonly bodyStartLine: number;
  readonly diagnostics: readonly Md2McpDiagnostic[];
}

const FRONTMATTER_DELIMITER = /^---[ \t]*$/;
const LANG_TAG_REGEX = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const UNSAFE_YAML_TAG_REGEX = /!!(?:js\/|python\/|ruby\/|perl\/)/i;
const VALID_VISIBILITIES = new Set<DocumentVisibility>([
  "public",
  "internal",
  "draft",
]);

/**
 * Safely extracts and validates YAML 1.2 frontmatter without executing any
 * custom tags or code. Reports exact file and line numbers on errors.
 */
export function parseFrontmatter(
  rawContent: string,
  filePath: string
): FrontmatterExtractionResult {
  const normalized = rawContent.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");

  if (!lines[0] || !FRONTMATTER_DELIMITER.test(lines[0])) {
    return {
      frontmatter: { tags: [] },
      body: normalized,
      bodyStartLine: 1,
      diagnostics: [],
    };
  }

  let closingLineIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line !== undefined && FRONTMATTER_DELIMITER.test(line)) {
      closingLineIndex = i;
      break;
    }
  }

  if (closingLineIndex === -1) {
    return {
      frontmatter: { tags: [] },
      body: normalized,
      bodyStartLine: 1,
      diagnostics: [
        {
          severity: "error",
          code: "FRONTMATTER_SYNTAX_ERROR",
          message: "Unterminated YAML frontmatter block (missing closing '---')",
          file: filePath,
          line: 1,
        },
      ],
    };
  }

  const yamlLines = lines.slice(1, closingLineIndex);
  const yamlSource = yamlLines.join("\n");
  const body = lines.slice(closingLineIndex + 1).join("\n");
  const bodyStartLine = closingLineIndex + 2;
  const diagnostics: Md2McpDiagnostic[] = [];

  for (let i = 0; i < yamlLines.length; i += 1) {
    const line = yamlLines[i];
    if (line && UNSAFE_YAML_TAG_REGEX.test(line)) {
      diagnostics.push({
        severity: "error",
        code: "FRONTMATTER_UNSAFE_TAG",
        message: "Executable or custom YAML tags are forbidden in frontmatter",
        file: filePath,
        line: i + 2,
      });
      return {
        frontmatter: { tags: [] },
        body,
        bodyStartLine,
        diagnostics,
      };
    }
  }

  if (yamlSource.trim().length === 0) {
    return {
      frontmatter: { tags: [] },
      body,
      bodyStartLine,
      diagnostics: [],
    };
  }

  const doc = parseDocument(yamlSource, {
    schema: "core",
    strict: true,
    uniqueKeys: true,
  });

  if (doc.errors.length > 0) {
    for (const err of doc.errors) {
      const pos = err.linePos?.[0];
      diagnostics.push({
        severity: "error",
        code: "FRONTMATTER_SYNTAX_ERROR",
        message: `Invalid YAML frontmatter: ${err.message}`,
        file: filePath,
        line: pos ? pos.line + 1 : 2,
        ...(pos ? { column: pos.col } : {}),
      });
    }
    return { frontmatter: { tags: [] }, body, bodyStartLine, diagnostics };
  }

  const parsed: unknown = doc.toJS();
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    diagnostics.push({
      severity: "error",
      code: "FRONTMATTER_INVALID_TYPE",
      message: "Frontmatter must be a YAML key-value mapping",
      file: filePath,
      line: 2,
    });
    return { frontmatter: { tags: [] }, body, bodyStartLine, diagnostics };
  }

  const record = parsed as Record<string, unknown>;
  let id: string | undefined;
  let title: string | undefined;
  let description: string | undefined;
  let category: string | undefined;
  let version: string | undefined;
  let lang: string | undefined;
  let visibility: DocumentVisibility | undefined;
  let order: number | undefined;
  const tags: string[] = [];

  if (record["id"] !== undefined) {
    if (typeof record["id"] !== "string") {
      diagnostics.push({
        severity: "error",
        code: "FRONTMATTER_INVALID_FIELD",
        message: "Frontmatter 'id' must be a string",
        file: filePath,
        line: 2,
      });
    } else {
      const normalizedId = normalizeExplicitDocumentId(record["id"]);
      if (!normalizedId) {
        diagnostics.push({
          severity: "error",
          code: "INVALID_DOCUMENT_ID",
          message: `Frontmatter 'id' is invalid: '${record["id"]}'`,
          file: filePath,
          line: 2,
          hint: "Use lowercase letters, digits, hyphens, underscores, or '/' segments without '..'",
        });
      } else {
        id = normalizedId;
      }
    }
  }

  if (record["title"] !== undefined) {
    if (typeof record["title"] !== "string") {
      diagnostics.push({
        severity: "error",
        code: "FRONTMATTER_INVALID_FIELD",
        message: "Frontmatter 'title' must be a string",
        file: filePath,
        line: 2,
      });
    } else {
      const cleanTitle = sanitizeMetadataText(record["title"], 200);
      if (cleanTitle) {
        title = cleanTitle;
      }
    }
  }

  if (record["description"] !== undefined) {
    if (typeof record["description"] !== "string") {
      diagnostics.push({
        severity: "error",
        code: "FRONTMATTER_INVALID_FIELD",
        message: "Frontmatter 'description' must be a string",
        file: filePath,
        line: 2,
      });
    } else {
      description = sanitizeMetadataText(record["description"], 500);
    }
  }

  if (record["category"] !== undefined) {
    if (typeof record["category"] !== "string") {
      diagnostics.push({
        severity: "error",
        code: "FRONTMATTER_INVALID_FIELD",
        message: "Frontmatter 'category' must be a string",
        file: filePath,
        line: 2,
      });
    } else {
      category = sanitizeCategory(record["category"]);
    }
  }

  if (record["tags"] !== undefined) {
    if (!Array.isArray(record["tags"])) {
      diagnostics.push({
        severity: "error",
        code: "FRONTMATTER_INVALID_FIELD",
        message: "Frontmatter 'tags' must be an array of strings",
        file: filePath,
        line: 2,
      });
    } else {
      const seen = new Set<string>();
      for (const rawTag of record["tags"]) {
        if (typeof rawTag !== "string") {
          diagnostics.push({
            severity: "error",
            code: "FRONTMATTER_INVALID_FIELD",
            message: "Each entry in frontmatter 'tags' must be a string",
            file: filePath,
            line: 2,
          });
          continue;
        }
        const sanitized = sanitizeTag(rawTag);
        if (sanitized && !seen.has(sanitized) && tags.length < 20) {
          seen.add(sanitized);
          tags.push(sanitized);
        }
      }
    }
  }

  if (record["version"] !== undefined) {
    if (typeof record["version"] !== "string" && typeof record["version"] !== "number") {
      diagnostics.push({
        severity: "error",
        code: "FRONTMATTER_INVALID_FIELD",
        message: "Frontmatter 'version' must be a string",
        file: filePath,
        line: 2,
      });
    } else {
      const cleanVersion = sanitizeMetadataText(String(record["version"]), 64);
      if (cleanVersion) {
        version = cleanVersion;
      }
    }
  }

  if (record["lang"] !== undefined) {
    if (typeof record["lang"] !== "string" || !LANG_TAG_REGEX.test(record["lang"].trim())) {
      diagnostics.push({
        severity: "error",
        code: "FRONTMATTER_INVALID_FIELD",
        message: "Frontmatter 'lang' must be a valid BCP-47 language tag (e.g. 'en', 'pt-BR')",
        file: filePath,
        line: 2,
      });
    } else {
      lang = record["lang"].trim();
    }
  }

  if (record["visibility"] !== undefined) {
    if (
      typeof record["visibility"] !== "string" ||
      !VALID_VISIBILITIES.has(record["visibility"] as DocumentVisibility)
    ) {
      diagnostics.push({
        severity: "error",
        code: "FRONTMATTER_INVALID_FIELD",
        message: "Frontmatter 'visibility' must be one of: public, internal, draft",
        file: filePath,
        line: 2,
      });
    } else {
      visibility = record["visibility"] as DocumentVisibility;
    }
  }

  if (record["order"] !== undefined) {
    if (typeof record["order"] !== "number" || !Number.isFinite(record["order"])) {
      diagnostics.push({
        severity: "error",
        code: "FRONTMATTER_INVALID_FIELD",
        message: "Frontmatter 'order' must be a finite number",
        file: filePath,
        line: 2,
      });
    } else {
      order = record["order"];
    }
  }

  const frontmatter: ParsedFrontmatter = {
    ...(id ? { id } : {}),
    ...(title ? { title } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(category ? { category } : {}),
    tags: tags.sort(),
    ...(version ? { version } : {}),
    ...(lang ? { lang } : {}),
    ...(visibility ? { visibility } : {}),
    ...(order !== undefined ? { order } : {}),
  };

  return { frontmatter, body, bodyStartLine, diagnostics };
}
