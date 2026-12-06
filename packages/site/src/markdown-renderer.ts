import MarkdownIt from "markdown-it";
import type { DocumentArtifact } from "@md2mcp/core/artifacts";

export function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function buildDocHref(basePath: string, docId: string, fragment?: string): string {
  const normalizedBase = basePath.endsWith("/") ? basePath : `${basePath}/`;
  const base = `${normalizedBase}docs/${docId}/`;
  return fragment ? `${base}#${encodeURIComponent(fragment)}` : base;
}

export function buildAssetHref(basePath: string, assetPath: string): string {
  const normalizedBase = basePath.endsWith("/") ? basePath : `${basePath}/`;
  const cleanAsset = assetPath.replace(/^\/+/, "");
  return `${normalizedBase}${cleanAsset}`;
}

/**
 * Safely renders normalized Markdown to static HTML (`html: false` prevents XSS),
 * adds deterministic heading `id` attributes matching `doc.headings`, and rewrites
 * validated internal `.md` links and relative static assets to static site URLs.
 */
export function renderDocumentMarkdownToHtml(
  doc: DocumentArtifact,
  basePath: string
): string {
  const md = new MarkdownIt({
    html: false,
    linkify: false,
    typographer: false,
  });

  const linkMap = new Map<string, { targetId: string; fragment?: string }>();
  for (const link of doc.links) {
    linkMap.set(link.rawTarget, {
      targetId: link.targetId,
      ...(link.fragment ? { fragment: link.fragment } : {}),
    });
  }

  const assetMap = new Map<string, string>();
  for (const asset of doc.assets) {
    assetMap.set(asset.rawTarget, asset.assetPath);
  }

  let headingIdx = 0;
  const defaultHeadingOpen =
    md.renderer.rules["heading_open"] ??
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules["heading_open"] = (tokens, idx, options, env, self) => {
    const heading = doc.headings[headingIdx];
    headingIdx += 1;
    if (heading) {
      tokens[idx]?.attrSet("id", heading.slug);
    }
    return defaultHeadingOpen(tokens, idx, options, env, self);
  };

  const defaultLinkOpen =
    md.renderer.rules["link_open"] ??
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules["link_open"] = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const href = token?.attrGet("href");
    if (token && href) {
      const internal = linkMap.get(href);
      if (internal) {
        token.attrSet(
          "href",
          buildDocHref(basePath, internal.targetId, internal.fragment)
        );
      } else {
        const assetPath = assetMap.get(href);
        if (assetPath) {
          token.attrSet("href", buildAssetHref(basePath, assetPath));
        } else if (/^https?:\/\//i.test(href)) {
          token.attrSet("rel", "noopener noreferrer");
          token.attrSet("target", "_blank");
        }
      }
    }
    return defaultLinkOpen(tokens, idx, options, env, self);
  };

  const defaultImage =
    md.renderer.rules["image"] ??
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules["image"] = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const src = token?.attrGet("src");
    if (token && src) {
      const assetPath = assetMap.get(src);
      if (assetPath) {
        token.attrSet("src", buildAssetHref(basePath, assetPath));
      }
      token.attrSet("loading", "lazy");
    }
    return defaultImage(tokens, idx, options, env, self);
  };

  return md.render(doc.markdown);
}
