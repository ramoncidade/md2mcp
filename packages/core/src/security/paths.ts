import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";

/**
 * Normalizes a relative path into canonical POSIX format (`a/b/c`) with no
 * leading `./` or trailing `/`.
 */
export function toPosixRelativePath(inputPath: string): string {
  const replaced = inputPath.replaceAll("\\", "/");
  const normalized = path.posix.normalize(replaced);
  if (normalized === ".") {
    return "";
  }
  return normalized.replace(/^\.\//, "").replace(/\/+$/, "");
}

/**
 * Resolves a candidate relative path against `baseDir` and verifies that the
 * lexical target stays strictly inside `baseDir`. Rejects absolute paths, NUL
 * bytes, and `..` traversal escaping the boundary.
 */
export function resolveContainedPath(
  baseDir: string,
  candidatePath: string
): { readonly ok: true; readonly resolved: string; readonly relativePosix: string } | { readonly ok: false; readonly reason: string } {
  if (candidatePath.includes("\0")) {
    return { ok: false, reason: "Path contains NUL byte" };
  }

  const normalizedCandidate = candidatePath.replaceAll("\\", "/");
  if (
    path.isAbsolute(candidatePath) ||
    normalizedCandidate.startsWith("/") ||
    /^[A-Za-z]:/.test(normalizedCandidate)
  ) {
    return { ok: false, reason: "Absolute paths are not allowed outside workspace root" };
  }

  const baseResolved = path.resolve(baseDir);
  const resolved = path.resolve(baseResolved, candidatePath);
  const relative = path.relative(baseResolved, resolved);

  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    return {
      ok: false,
      reason: `Path '${candidatePath}' escapes allowed directory`,
    };
  }

  return {
    ok: true,
    resolved,
    relativePosix: toPosixRelativePath(relative),
  };
}

/**
 * Inspects a path on disk to enforce symlink containment:
 * - If `allowSymlinksWithinRoot` is false, any symlink is rejected.
 * - Even if true, any symlink resolving outside `realRoot` is ALWAYS rejected.
 */
export function verifyFilesystemContainment(
  realRoot: string,
  targetPath: string,
  allowSymlinksWithinRoot: boolean
):
  | { readonly ok: true; readonly realPath: string; readonly isSymlink: boolean }
  | { readonly ok: false; readonly code: "SYMLINK_REJECTED" | "SYMLINK_ESCAPE" | "PATH_TRAVERSAL"; readonly reason: string } {
  const normalizedRoot = path.resolve(realRoot);
  const stat = lstatSync(targetPath);
  const isSymlink = stat.isSymbolicLink();

  if (isSymlink && !allowSymlinksWithinRoot) {
    return {
      ok: false,
      code: "SYMLINK_REJECTED",
      reason: "Symlinks are disabled by ingestion policy",
    };
  }

  let realTarget: string;
  try {
    realTarget = realpathSync(targetPath);
  } catch {
    return {
      ok: false,
      code: "SYMLINK_ESCAPE",
      reason: "Broken or unreadable symlink target",
    };
  }

  const relFromRoot = path.relative(normalizedRoot, realTarget);
  if (relFromRoot.startsWith("..") || path.isAbsolute(relFromRoot)) {
    return {
      ok: false,
      code: isSymlink ? "SYMLINK_ESCAPE" : "PATH_TRAVERSAL",
      reason: "Resolved path escapes allowed workspace directory",
    };
  }

  return { ok: true, realPath: realTarget, isSymlink };
}

/**
 * Detects binary content (NUL bytes or invalid UTF-8 sequences) so binary files
 * masquerading as `.md` are safely rejected.
 */
export function isLikelyBinary(buffer: Uint8Array): boolean {
  const sampleLength = Math.min(buffer.length, 8192);
  for (let i = 0; i < sampleLength; i += 1) {
    if (buffer[i] === 0) {
      return true;
    }
  }
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    decoder.decode(buffer);
    return false;
  } catch {
    return true;
  }
}

/**
 * Deterministic, zero-dependency POSIX glob matcher supporting `*`, `**`, and `?`.
 */
export function globToRegExp(pattern: string): RegExp {
  const cleaned = toPosixRelativePath(pattern);
  let regex = "^";
  let i = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (ch === "*" && next === "*") {
      const after = cleaned[i + 2];
      if (after === "/") {
        // `**/` matches zero or more directories
        regex += "(?:.*/)?";
        i += 3;
      } else {
        regex += ".*";
        i += 2;
      }
    } else if (ch === "*") {
      regex += "[^/]*";
      i += 1;
    } else if (ch === "?") {
      regex += "[^/]";
      i += 1;
    } else if (ch !== undefined) {
      regex += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
      i += 1;
    }
  }

  regex += "$";
  return new RegExp(regex);
}

export function matchesAnyGlob(
  posixPath: string,
  patterns: readonly string[]
): boolean {
  const normalized = toPosixRelativePath(posixPath);
  for (const pattern of patterns) {
    if (!pattern || pattern.trim().length === 0) {
      continue;
    }
    if (globToRegExp(pattern).test(normalized)) {
      return true;
    }
  }
  return false;
}
