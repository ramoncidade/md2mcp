import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import type { ResolvedMd2McpConfig } from "../config/schema.js";
import type { Md2McpDiagnostic } from "../diagnostics.js";
import {
  isLikelyBinary,
  matchesAnyGlob,
  toPosixRelativePath,
  verifyFilesystemContainment,
} from "../security/paths.js";

export interface DiscoveredFile {
  readonly relativePosixPath: string;
  readonly absolutePath: string;
  readonly sizeBytes: number;
  readonly rawContent: string;
}

export interface DiscoveryResult {
  readonly files: readonly DiscoveredFile[];
  readonly diagnostics: readonly Md2McpDiagnostic[];
}

const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown"]);

/**
 * Deterministically walks `config.source.absoluteRoot` applying include/exclude
 * globs, mandatory security excludes, symlink containment, binary detection,
 * and file size/count limits.
 */
export function discoverMarkdownFiles(
  config: ResolvedMd2McpConfig
): DiscoveryResult {
  const diagnostics: Md2McpDiagnostic[] = [];
  const files: DiscoveredFile[] = [];

  if (!existsSync(config.source.absoluteRoot)) {
    diagnostics.push({
      severity: "error",
      code: "CONFIG_SCHEMA_ERROR",
      message: `Source root directory does not exist: ${config.source.root}`,
    });
    return { files, diagnostics };
  }

  const realRoot = realpathSync(config.source.absoluteRoot);

  const walk = (currentDir: string, relativeDirPosix: string): void => {
    const entries = readdirSync(currentDir).sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0
    );

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry);
      const relPosix = relativeDirPosix ? `${relativeDirPosix}/${entry}` : entry;
      const stat = lstatSync(fullPath);

      const isHidden = entry.startsWith(".");
      const isExcluded =
        isHidden ||
        matchesAnyGlob(relPosix, config.source.effectiveExclude) ||
        matchesAnyGlob(`${relPosix}/`, config.source.effectiveExclude);

      if (isExcluded) {
        continue;
      }

      if (stat.isSymbolicLink()) {
        const containment = verifyFilesystemContainment(
          realRoot,
          fullPath,
          config.source.allowSymlinksWithinRoot
        );
        if (!containment.ok) {
          diagnostics.push({
            severity: "error",
            code: containment.code,
            message: `${containment.reason}: ${relPosix}`,
            file: relPosix,
          });
          continue;
        }
        const realStat = lstatSync(containment.realPath);
        if (realStat.isDirectory()) {
          walk(containment.realPath, relPosix);
          continue;
        }
      } else if (stat.isDirectory()) {
        walk(fullPath, relPosix);
        continue;
      }

      const ext = path.posix.extname(entry).toLowerCase();
      if (!MARKDOWN_EXTENSIONS.has(ext)) {
        continue;
      }

      if (!matchesAnyGlob(relPosix, config.source.include)) {
        continue;
      }

      if (files.length >= config.limits.maxDocuments) {
        diagnostics.push({
          severity: "error",
          code: "MAX_DOCUMENTS_EXCEEDED",
          message: `Maximum document count (${config.limits.maxDocuments}) exceeded`,
          file: relPosix,
        });
        return;
      }

      const buffer = readFileSync(fullPath);
      if (buffer.byteLength > config.limits.maxDocumentBytes) {
        diagnostics.push({
          severity: "error",
          code: "FILE_TOO_LARGE",
          message: `Markdown file exceeds maxDocumentBytes (${buffer.byteLength} > ${config.limits.maxDocumentBytes})`,
          file: relPosix,
        });
        continue;
      }

      if (isLikelyBinary(buffer)) {
        diagnostics.push({
          severity: "error",
          code: "BINARY_FILE_REJECTED",
          message: `File appears to be binary or invalid UTF-8 and cannot be ingested as Markdown`,
          file: relPosix,
        });
        continue;
      }

      files.push({
        relativePosixPath: toPosixRelativePath(relPosix),
        absolutePath: fullPath,
        sizeBytes: buffer.byteLength,
        rawContent: buffer.toString("utf8"),
      });
    }
  };

  walk(realRoot, "");

  files.sort((a, b) =>
    a.relativePosixPath < b.relativePosixPath
      ? -1
      : a.relativePosixPath > b.relativePosixPath
        ? 1
        : 0
  );

  return { files, diagnostics };
}
