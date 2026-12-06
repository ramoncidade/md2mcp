import type {
  ArtifactManifest,
  DocumentArtifact,
  LexicalIndex,
  NavigationEntry,
} from "@md2mcp/core/artifacts";
import {
  buildDocHref,
  escapeHtml,
  renderDocumentMarkdownToHtml,
} from "./markdown-renderer.js";

function renderShell(params: {
  readonly title: string;
  readonly description: string;
  readonly lang: string;
  readonly basePath: string;
  readonly projectName: string;
  readonly buildHash: string;
  readonly bodyHtml: string;
  readonly inlineIndexJson?: string;
}): string {
  const base = params.basePath.endsWith("/")
    ? params.basePath
    : `${params.basePath}/`;
  const inlineScript = params.inlineIndexJson
    ? `<script>window.__MD2MCP_INDEX__=${params.inlineIndexJson};</script>\n`
    : "";

  return `<!DOCTYPE html>
<html lang="${escapeHtml(params.lang)}" data-base-path="${escapeHtml(base)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(params.title)}</title>
  <meta name="description" content="${escapeHtml(params.description)}" />
  <link rel="stylesheet" href="${escapeHtml(base)}assets/style.css" />
</head>
<body>
  <a class="skip-link" href="#main-content">Skip to content</a>
  <header class="site-header">
    <div class="header-inner">
      <a class="brand" href="${escapeHtml(base)}">${escapeHtml(params.projectName)}</a>
      <div class="search-box" role="search">
        <label class="skip-link" for="md2mcp-search-input">Search documentation</label>
        <input
          id="md2mcp-search-input"
          class="search-input"
          type="search"
          placeholder="Search docs (press /)"
          autocomplete="off"
          aria-label="Search documentation"
        />
        <div id="md2mcp-search-results" class="search-results" role="region" aria-live="polite" hidden></div>
      </div>
    </div>
  </header>
  ${params.bodyHtml}
  <footer class="site-footer">
    Generated statically by <strong>md2mcp</strong> · Build <code>${escapeHtml(params.buildHash.slice(0, 12))}</code> · Single source of truth for humans &amp; MCP agents
  </footer>
  ${inlineScript}<script src="${escapeHtml(base)}assets/search.js" defer></script>
</body>
</html>
`;
}

function renderSidebar(
  manifest: ArtifactManifest,
  currentDocId?: string
): string {
  const docById = new Map(manifest.documents.map((d) => [d.id, d]));
  const sections = manifest.categories
    .map((cat) => {
      const items = cat.documentIds
        .map((id) => {
          const doc = docById.get(id);
          if (!doc) return "";
          const href = buildDocHref(manifest.site.basePath, doc.id);
          const currentAttr =
            currentDocId === doc.id ? ' aria-current="page"' : "";
          return `<li><a href="${escapeHtml(href)}"${currentAttr}>${escapeHtml(doc.title)}</a></li>`;
        })
        .join("\n");
      return `<h2>${escapeHtml(cat.slug)}</h2>\n<ul>\n${items}\n</ul>`;
    })
    .join("\n");

  return `<nav class="sidebar" aria-label="Documentation navigation">\n${sections}\n</nav>`;
}

export function renderHomePage(
  manifest: ArtifactManifest,
  lexicalIndex: LexicalIndex
): string {
  const mcpBanner = manifest.site.mcpEndpointUrl
    ? `<section class="mcp-banner" aria-label="MCP Endpoint">
        <strong>MCP Endpoint:</strong> <code>${escapeHtml(manifest.site.mcpEndpointUrl)}</code>
        · Server <code>${escapeHtml(manifest.mcp.serverName)}</code>
        · ${manifest.stats.totalDocuments} indexed documents
      </section>`
    : `<section class="mcp-banner" aria-label="MCP Metadata">
        <strong>MCP Server:</strong> <code>${escapeHtml(manifest.mcp.serverName)}</code>
        · Resource prefix <code>${escapeHtml(manifest.mcp.uriPrefix)}</code>
        · ${manifest.stats.totalDocuments} indexed documents
      </section>`;

  const categoryButtons =
    manifest.categories.length > 0
      ? `<div class="filter-bar" role="group" aria-label="Filter by category">
          <button type="button" class="pill" data-filter-type="category" data-filter-value="all" aria-pressed="true">All categories (${manifest.stats.totalDocuments})</button>
          ${manifest.categories
            .map(
              (c) =>
                `<button type="button" class="pill" data-filter-type="category" data-filter-value="${escapeHtml(c.slug)}" aria-pressed="false">${escapeHtml(c.slug)} (${c.count})</button>`
            )
            .join("\n")}
        </div>`
      : "";

  const tagButtons =
    manifest.tags.length > 0
      ? `<div class="filter-bar" role="group" aria-label="Filter by tag">
          <button type="button" class="pill" data-filter-type="tag" data-filter-value="all" aria-pressed="true">All tags</button>
          ${manifest.tags
            .map(
              (t) =>
                `<button type="button" class="pill" data-filter-type="tag" data-filter-value="${escapeHtml(t.slug)}" aria-pressed="false">#${escapeHtml(t.slug)} (${t.count})</button>`
            )
            .join("\n")}
        </div>`
      : "";

  const catalogContent =
    manifest.documents.length === 0
      ? `<div class="empty-state"><h2>No published documents yet</h2><p>Add public Markdown files matching <code>source.include</code> and run <code>md2mcp build</code>.</p></div>`
      : `<div class="card-grid">
          ${manifest.documents
            .map((doc) => {
              const href = buildDocHref(manifest.site.basePath, doc.id);
              const tagsHtml = doc.tags
                .map((t) => `<span class="pill">#${escapeHtml(t)}</span>`)
                .join(" ");
              return `<article class="doc-card" data-doc-card data-category="${escapeHtml(doc.category)}" data-tags="${escapeHtml(doc.tags.join(","))}">
                <h3><a href="${escapeHtml(href)}">${escapeHtml(doc.title)}</a></h3>
                <p>${escapeHtml(doc.description || doc.uri)}</p>
                <div class="meta-row">
                  <span class="pill">${escapeHtml(doc.category)}</span>
                  ${tagsHtml}
                </div>
              </article>`;
            })
            .join("\n")}
        </div>
        <div id="md2mcp-filter-empty" class="empty-state" hidden>
          <p>No documents match the selected category and tag filters.</p>
        </div>`;

  const bodyHtml = `<main id="main-content" class="layout-home">
    <header class="doc-header">
      <h1>${escapeHtml(manifest.project.name)}</h1>
      ${manifest.project.description ? `<p>${escapeHtml(manifest.project.description)}</p>` : ""}
    </header>
    ${mcpBanner}
    ${categoryButtons}
    ${tagButtons}
    ${catalogContent}
  </main>`;

  // Embed compact index inline on home page so offline/file:// search works seamlessly
  const safeInlineIndex = JSON.stringify(lexicalIndex).replaceAll("<", "\\u003c");

  return renderShell({
    title: manifest.project.name,
    description:
      manifest.project.description ||
      `${manifest.project.name} static documentation`,
    lang: manifest.project.defaultLang,
    basePath: manifest.site.basePath,
    projectName: manifest.project.name,
    buildHash: manifest.buildHash,
    bodyHtml,
    inlineIndexJson: safeInlineIndex,
  });
}

export function renderDocumentPage(
  manifest: ArtifactManifest,
  doc: DocumentArtifact,
  nav: NavigationEntry | undefined
): string {
  const sidebarHtml = renderSidebar(manifest, doc.id);
  const renderedBody = renderDocumentMarkdownToHtml(
    doc,
    manifest.site.basePath
  );

  const tocHeadings = doc.headings.filter((h) => h.depth >= 2 && h.depth <= 4);
  const tocHtml =
    tocHeadings.length > 0
      ? `<aside class="toc" aria-label="On this page">
          <h2>On this page</h2>
          <ul>
            ${tocHeadings
              .map(
                (h) =>
                  `<li class="depth-${h.depth}"><a href="#${escapeHtml(h.slug)}">${escapeHtml(h.text)}</a></li>`
              )
              .join("\n")}
          </ul>
        </aside>`
      : `<aside class="toc" aria-label="On this page"></aside>`;

  const docById = new Map(manifest.documents.map((d) => [d.id, d]));
  const prevDoc = nav?.prevId ? docById.get(nav.prevId) : undefined;
  const nextDoc = nav?.nextId ? docById.get(nav.nextId) : undefined;

  const pagerHtml =
    prevDoc || nextDoc
      ? `<nav class="pager" aria-label="Previous and next documents">
          <div>${
            prevDoc
              ? `<a href="${escapeHtml(buildDocHref(manifest.site.basePath, prevDoc.id))}">&larr; ${escapeHtml(prevDoc.title)}</a>`
              : ""
          }</div>
          <div>${
            nextDoc
              ? `<a href="${escapeHtml(buildDocHref(manifest.site.basePath, nextDoc.id))}">${escapeHtml(nextDoc.title)} &rarr;</a>`
              : ""
          }</div>
        </nav>`
      : "";

  const tagsHtml = doc.tags
    .map((t) => `<span class="pill">#${escapeHtml(t)}</span>`)
    .join(" ");

  const bodyHtml = `<div class="layout">
    ${sidebarHtml}
    <main id="main-content" class="prose">
      <header class="doc-header">
        <h1>${escapeHtml(doc.title)}</h1>
        ${doc.description ? `<p>${escapeHtml(doc.description)}</p>` : ""}
        <div class="meta-row">
          <span class="pill">${escapeHtml(doc.category)}</span>
          ${tagsHtml}
          <span>v${escapeHtml(doc.version)}</span>
          <span>${doc.wordCount} words</span>
          <span>URI: <code>${escapeHtml(doc.uri)}</code></span>
        </div>
      </header>
      <article>
        ${renderedBody || '<div class="empty-state"><p>This document has no body content yet.</p></div>'}
      </article>
      ${pagerHtml}
    </main>
    ${tocHtml}
  </div>`;

  return renderShell({
    title: `${doc.title} · ${manifest.project.name}`,
    description: doc.description || doc.title,
    lang: doc.lang,
    basePath: manifest.site.basePath,
    projectName: manifest.project.name,
    buildHash: manifest.buildHash,
    bodyHtml,
  });
}

export function renderNotFoundPage(manifest: ArtifactManifest): string {
  const base = manifest.site.basePath.endsWith("/")
    ? manifest.site.basePath
    : `${manifest.site.basePath}/`;
  const bodyHtml = `<main id="main-content" class="layout-home">
    <div class="empty-state">
      <h1>404 — Document Not Found</h1>
      <p>The requested documentation page does not exist in this published version.</p>
      <p><a href="${escapeHtml(base)}">Return to documentation home</a></p>
    </div>
  </main>`;

  return renderShell({
    title: `Not Found · ${manifest.project.name}`,
    description: "Page not found",
    lang: manifest.project.defaultLang,
    basePath: manifest.site.basePath,
    projectName: manifest.project.name,
    buildHash: manifest.buildHash,
    bodyHtml,
  });
}

export function renderSitemapXml(manifest: ArtifactManifest): string {
  const base = manifest.site.basePath.endsWith("/")
    ? manifest.site.basePath
    : `${manifest.site.basePath}/`;
  const urls = [
    base,
    ...manifest.documents.map((d) => buildDocHref(base, d.id)),
  ];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map((u) => `  <url><loc>${escapeHtml(u)}</loc></url>`),
    "</urlset>",
    "",
  ].join("\n");
}
