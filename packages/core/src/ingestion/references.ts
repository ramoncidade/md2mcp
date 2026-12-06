import { existsSync, lstatSync } from "node:fs";
import path from "node:path";
import MarkdownIt from "markdown-it";
import type { Md2McpDiagnostic } from "../diagnostics.js";
import { resolveContainedPath, toPosixRelativePath } from "../security/paths.js";

export type ReferenceKind = "external" | "anchor" | "document" | "asset" | "directory";

export interface ExtractedReference {
  readonly kind: ReferenceKind;
  readonly rawTarget: string;
  readonly resolvedPath?: string;
  readonly fragment?: string;
  readonly isImage: boolean;
  readonly line: number;
}

export interface ReferenceExtractionResult {
  readonly references: readonly ExtractedReference[];
  readonly diagnostics: readonly Md2McpDiagnostic[];
}

const mdParser = new MarkdownIt({
  html: false,
  linkify: false,
  typographer: false,
});
// Allow the inspection-only parser to emit link_open tokens for unsafe schemes
// so extractReferences can emit explicit DANGEROUS_LINK_SCHEME diagnostics.
mdParser.validateLink = () => true;

const EXTERNAL_SCHEME_REGEX = /^(?:https?|mailto):/i;
const DANGEROUS_SCHEME_REGEX = /^(?:javascript|vbscript|file):/i;
const DANGEROUS_DATA_REGEX = /^data:(?!image\/(?:png|jpeg|gif|webp);base64,)/i;
const MARKDOWN_EXT_REGEX = /\.(?:md|markdown)$/i;

function splitTargetAndFragment(raw: string): { pathPart: string; fragment?: string } {
  const hashIdx = raw.indexOf("#");
  if (hashIdx === -1) {
    return { pathPart: raw };
  }
  const pathPart = raw.slice(0, hashIdx);
  const fragment = raw.slice(hashIdx + 1);
  return fragment ? { pathPart, fragment } : { pathPart };
}

function stripQuery(pathPart: string): string {
  const qIdx = pathPart.indexOf("?");
  return qIdx === -1 ? pathPart : pathPart.slice(0, qIdx);
}

/**
 * Extracts all Markdown links and images safely via markdown-it tokens (ignoring
 * fenced/inline code), resolves relative paths strictly inside `sourceRoot`,
 * and flags dangerous URL schemes or path traversal with exact line numbers.
 */
export function extractReferences(
  markdownBody: string,
  sourceRelativePosixPath: string,
  sourceAbsoluteRoot: string,
  bodyStartLine: number,
  allowedAssetExtensions: readonly string[]
): ReferenceExtractionResult {
  const tokens = mdParser.parse(markdownBody, {});
  const references: ExtractedReference[] = [];
  const diagnostics: Md2McpDiagnostic[] = [];

  const docDirPosix = path.posix.dirname(
    toPosixRelativePath(sourceRelativePosixPath)
  );
  const docDirPrefix = docDirPosix === "." ? "" : `${docDirPosix}/`;
  const allowedExtSet = new Set(
    allowedAssetExtensions.map((ext) => ext.toLowerCase())
  );

  for (const token of tokens) {
    if (token.type !== "inline" || !token.children) {
      continue;
    }
    let line = (token.map?.[0] ?? 0) + bodyStartLine;

    for (const child of token.children) {
      if (child.type === "softbreak" || child.type === "hardbreak") {
        line += 1;
        continue;
      }
      let rawTarget: string | null = null;
      let isImage = false;

      if (child.type === "link_open") {
        rawTarget = child.attrGet("href");
      } else if (child.type === "image") {
        rawTarget = child.attrGet("src");
        isImage = true;
      }

      if (!rawTarget) {
        continue;
      }

      const trimmed = rawTarget.trim();
      if (!trimmed) {
        continue;
      }

      if (DANGEROUS_SCHEME_REGEX.test(trimmed) || DANGEROUS_DATA_REGEX.test(trimmed)) {
        diagnostics.push({
          severity: "error",
          code: "DANGEROUS_LINK_SCHEME",
          message: `Disallowed URL scheme in reference '${trimmed}'`,
          file: sourceRelativePosixPath,
          line,
          hint: "Only relative links, anchors, http(s), or mailto links are permitted",
        });
        continue;
      }

      if (EXTERNAL_SCHEME_REGEX.test(trimmed)) {
        references.push({
          kind: "external",
          rawTarget: trimmed,
          isImage,
          line,
        });
        continue;
      }

      if (trimmed.startsWith("#")) {
        const fragment = trimmed.slice(1);
        references.push({
          kind: "anchor",
          rawTarget: trimmed,
          ...(fragment ? { fragment } : {}),
          isImage,
          line,
        });
        continue;
      }

      const { pathPart, fragment } = splitTargetAndFragment(trimmed);
      const cleanPath = stripQuery(decodeURIComponentSafe(pathPart));

      if (!cleanPath) {
        references.push({
          kind: "anchor",
          rawTarget: trimmed,
          ...(fragment ? { fragment } : {}),
          isImage,
          line,
        });
        continue;
      }

      const candidateRelative = cleanPath.startsWith("/")
        ? cleanPath
        : `${docDirPrefix}${cleanPath}`;
      const containment = resolveContainedPath(sourceAbsoluteRoot, candidateRelative);

      if (!containment.ok) {
        diagnostics.push({
          severity: "error",
          code: "PATH_TRAVERSAL",
          message: `Reference '${trimmed}' escapes allowed documentation root`,
          file: sourceRelativePosixPath,
          line,
        });
        continue;
      }

      const isMarkdownTarget = !isImage && MARKDOWN_EXT_REGEX.test(containment.relativePosix);
      if (isMarkdownTarget) {
        references.push({
          kind: "document",
          rawTarget: trimmed,
          resolvedPath: containment.relativePosix,
          ...(fragment ? { fragment } : {}),
          isImage: false,
          line,
        });
      } else {
        const ext = path.posix.extname(containment.relativePosix).toLowerCase();
        if (
          !isImage &&
          !ext &&
          existsSync(containment.resolved) &&
          lstatSync(containment.resolved).isDirectory()
        ) {
          // Directory link inside workspace root (e.g., `[examples/](examples/)`):
          // resolve to contained README.md / index.md if present, else classify as directory link.
          const readmeCandidate = path.posix.join(containment.relativePosix, "README.md");
          const indexCandidate = path.posix.join(containment.relativePosix, "index.md");
          if (existsSync(path.join(containment.resolved, "README.md"))) {
            references.push({
              kind: "document",
              rawTarget: trimmed,
              resolvedPath: readmeCandidate,
              ...(fragment ? { fragment } : {}),
              isImage: false,
              line,
            });
          } else if (existsSync(path.join(containment.resolved, "index.md"))) {
            references.push({
              kind: "document",
              rawTarget: trimmed,
              resolvedPath: indexCandidate,
              ...(fragment ? { fragment } : {}),
              isImage: false,
              line,
            });
          } else {
            references.push({
              kind: "directory",
              rawTarget: trimmed,
              resolvedPath: containment.relativePosix,
              isImage: false,
              line,
            });
          }
          continue;
        }
        if (!ext || !allowedExtSet.has(ext)) {
          diagnostics.push({
            severity: "error",
            code: "DISALLOWED_ASSET_EXTENSION",
            message: `Referenced asset '${trimmed}' uses disallowed extension '${ext || "(none)"}'`,
            file: sourceRelativePosixPath,
            line,
            hint: `Allowed extensions: ${allowedAssetExtensions.join(", ")}`,
          });
          continue;
        }
        references.push({
          kind: "asset",
          rawTarget: trimmed,
          resolvedPath: containment.relativePosix,
          ...(fragment ? { fragment } : {}),
          isImage,
          line,
        });
      }
    }
  }

  return { references, diagnostics };
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
