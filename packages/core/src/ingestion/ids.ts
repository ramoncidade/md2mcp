import { toPosixRelativePath } from "../security/paths.js";

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F-\u009F]/g;
const HTML_TAG_REGEX = /<[^>]*>/g;
const STABLE_ID_REGEX = /^[a-z0-9](?:[a-z0-9/_-]{0,126}[a-z0-9])?$/;

/**
 * Sanitizes free-form metadata text (titles, descriptions) by stripping HTML
 * tags, control characters, and collapsing whitespace.
 */
export function sanitizeMetadataText(raw: string, maxLength: number): string {
  const cleaned = raw
    .replace(CONTROL_CHARS_REGEX, " ")
    .replace(HTML_TAG_REGEX, "")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  return cleaned.slice(0, maxLength).trim();
}

/**
 * Slugifies a path segment, category, or tag into safe ASCII-compatible lowercase tokens.
 * Preserves Unicode letters/digits by NFKD diacritic folding before stripping unsafe chars.
 */
export function slugifySegment(raw: string): string {
  const folded = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  return folded
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "");
}

export function sanitizeCategory(raw: string): string {
  const slug = slugifySegment(raw);
  return (slug || "general").slice(0, 64);
}

export function sanitizeTag(raw: string): string | null {
  const slug = slugifySegment(raw);
  if (!slug) {
    return null;
  }
  return slug.slice(0, 64);
}

export function isValidStableDocumentId(id: string): boolean {
  if (!STABLE_ID_REGEX.test(id)) {
    return false;
  }
  if (id.includes("..") || id.includes("//")) {
    return false;
  }
  return true;
}

/**
 * Derives a deterministic stable document ID from a POSIX relative path
 * (e.g., `docs/Guides/Getting Started.md` -> `docs/guides/getting-started`).
 * Nested `index.md` / `README.md` collapse to their parent folder slug;
 * root `README.md` maps deterministically to `index`.
 */
export function deriveDocumentIdFromPath(relativePosixPath: string): string {
  const normalized = toPosixRelativePath(relativePosixPath);
  const withoutExt = normalized.replace(/\.(?:md|markdown)$/i, "");
  const rawSegments = withoutExt.split("/").filter(Boolean);

  const slugSegments = rawSegments
    .map((segment) => slugifySegment(segment))
    .filter(Boolean);

  if (slugSegments.length === 0) {
    return "index";
  }

  const last = slugSegments[slugSegments.length - 1];
  if (last === "index" || last === "readme") {
    if (slugSegments.length === 1) {
      return "index";
    }
    return slugSegments.slice(0, -1).join("/");
  }

  return slugSegments.join("/");
}

/**
 * Normalizes and validates an explicit frontmatter `id` override.
 */
export function normalizeExplicitDocumentId(rawId: string): string | null {
  const normalized = toPosixRelativePath(rawId)
    .toLowerCase()
    .split("/")
    .filter(Boolean)
    .map((seg) => slugifySegment(seg))
    .filter(Boolean)
    .join("/");

  if (!normalized || !isValidStableDocumentId(normalized)) {
    return null;
  }
  return normalized;
}

export function buildDocumentUri(uriPrefix: string, id: string): string {
  const normalizedPrefix = uriPrefix.endsWith("/") ? uriPrefix : `${uriPrefix}/`;
  return `${normalizedPrefix}${id}`;
}

export function humanizeFilename(relativePosixPath: string): string {
  const normalized = toPosixRelativePath(relativePosixPath);
  const base = normalized
    .split("/")
    .pop()
    ?.replace(/\.(?:md|markdown)$/i, "");
  if (!base) {
    return "Untitled Document";
  }
  const words = base
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1));

  return words.join(" ") || "Untitled Document";
}
