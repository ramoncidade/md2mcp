export const SITE_CSS = `:root {
  --bg: #ffffff;
  --bg-subtle: #f8fafc;
  --bg-code: #f1f5f9;
  --text: #0f172a;
  --text-muted: #475569;
  --border: #e2e8f0;
  --accent: #1d4ed8;
  --accent-hover: #1e40af;
  --accent-soft: #eff6ff;
  --focus: #2563eb;
  --font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0b1120;
    --bg-subtle: #111827;
    --bg-code: #1e293b;
    --text: #f1f5f9;
    --text-muted: #94a3b8;
    --border: #1e293b;
    --accent: #60a5fa;
    --accent-hover: #93c5fd;
    --accent-soft: #172554;
    --focus: #60a5fa;
  }
}

*, *::before, *::after { box-sizing: border-box; }

html {
  font-family: var(--font-sans);
  color: var(--text);
  background: var(--bg);
  line-height: 1.65;
  scroll-behavior: smooth;
}

body {
  margin: 0;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}

a {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 2px;
}

a:hover { color: var(--accent-hover); }

:focus-visible {
  outline: 3px solid var(--focus);
  outline-offset: 2px;
  border-radius: 4px;
}

.skip-link {
  position: absolute;
  left: -9999px;
  top: 0;
  background: var(--accent);
  color: #ffffff;
  padding: 0.75rem 1rem;
  z-index: 1000;
  text-decoration: none;
  font-weight: 600;
}

.skip-link:focus {
  left: 0.75rem;
  top: 0.75rem;
}

.site-header {
  position: sticky;
  top: 0;
  z-index: 50;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
  padding: 0.75rem 1.25rem;
}

.header-inner {
  max-width: 84rem;
  margin: 0 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 1rem;
  justify-content: space-between;
}

.brand {
  font-weight: 700;
  font-size: 1.125rem;
  color: var(--text);
  text-decoration: none;
}

.search-box {
  position: relative;
  flex: 1 1 16rem;
  max-width: 28rem;
}

.search-input {
  width: 100%;
  padding: 0.5rem 0.875rem;
  border: 1px solid var(--border);
  border-radius: 0.5rem;
  background: var(--bg-subtle);
  color: var(--text);
  font-size: 0.95rem;
}

.search-results {
  position: absolute;
  top: calc(100% + 0.35rem);
  left: 0;
  right: 0;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 0.5rem;
  box-shadow: 0 10px 25px rgba(0, 0, 0, 0.14);
  max-height: 24rem;
  overflow-y: auto;
  z-index: 100;
  padding: 0.5rem;
}

.search-results[hidden] { display: none; }

.search-result-item {
  display: block;
  padding: 0.6rem 0.75rem;
  border-radius: 0.375rem;
  text-decoration: none;
  color: var(--text);
}

.search-result-item:hover { background: var(--accent-soft); }

.search-result-title {
  font-weight: 600;
  display: block;
}

.search-result-meta {
  font-size: 0.8rem;
  color: var(--text-muted);
  display: block;
}

.layout {
  max-width: 84rem;
  width: 100%;
  margin: 0 auto;
  padding: 1.5rem 1.25rem 3rem;
  display: grid;
  grid-template-columns: 16rem minmax(0, 1fr) 14rem;
  gap: 2rem;
  flex: 1;
}

.layout-home {
  max-width: 72rem;
  width: 100%;
  margin: 0 auto;
  padding: 2rem 1.25rem 3rem;
  flex: 1;
}

.sidebar {
  border-right: 1px solid var(--border);
  padding-right: 1rem;
}

.sidebar h2 {
  font-size: 0.78rem;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
  margin: 1.25rem 0 0.5rem;
}

.sidebar h2:first-child { margin-top: 0; }

.sidebar ul, .toc ul {
  list-style: none;
  padding: 0;
  margin: 0;
}

.sidebar a {
  display: block;
  padding: 0.3rem 0.5rem;
  border-radius: 0.375rem;
  color: var(--text);
  text-decoration: none;
  font-size: 0.92rem;
}

.sidebar a:hover { background: var(--bg-subtle); }

.sidebar a[aria-current="page"] {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}

.toc {
  font-size: 0.85rem;
  border-left: 1px solid var(--border);
  padding-left: 1rem;
}

.toc h2 {
  font-size: 0.78rem;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
  margin: 0 0 0.5rem;
}

.toc li { margin: 0.3rem 0; }
.toc li.depth-3 { padding-left: 0.75rem; }
.toc li.depth-4 { padding-left: 1.5rem; }
.toc a { color: var(--text-muted); text-decoration: none; }
.toc a:hover { color: var(--accent); }

.doc-header {
  border-bottom: 1px solid var(--border);
  padding-bottom: 1rem;
  margin-bottom: 1.5rem;
}

.doc-header h1 {
  margin: 0 0 0.5rem;
  font-size: 2rem;
  line-height: 1.25;
}

.meta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.75rem;
  font-size: 0.82rem;
  color: var(--text-muted);
}

.pill {
  display: inline-block;
  padding: 0.15rem 0.55rem;
  border-radius: 9999px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--text);
  font-size: 0.8rem;
  text-decoration: none;
  cursor: pointer;
}

.pill[aria-pressed="true"] {
  background: var(--accent);
  border-color: var(--accent);
  color: #ffffff;
}

.prose {
  max-width: 48rem;
}

.prose h1, .prose h2, .prose h3, .prose h4 {
  margin-top: 1.75rem;
  line-height: 1.3;
}

.prose pre {
  background: var(--bg-code);
  padding: 1rem;
  border-radius: 0.5rem;
  overflow-x: auto;
  border: 1px solid var(--border);
}

.prose code {
  font-family: var(--font-mono);
  font-size: 0.9em;
  background: var(--bg-code);
  padding: 0.12rem 0.35rem;
  border-radius: 0.25rem;
}

.prose pre code { background: none; padding: 0; }

.prose table {
  width: 100%;
  border-collapse: collapse;
  margin: 1rem 0;
  font-size: 0.92rem;
}

.prose th, .prose td {
  border: 1px solid var(--border);
  padding: 0.5rem 0.75rem;
  text-align: left;
}

.prose th { background: var(--bg-subtle); }

.prose img { max-width: 100%; height: auto; border-radius: 0.5rem; }

.pager {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  margin-top: 2.5rem;
  padding-top: 1.25rem;
  border-top: 1px solid var(--border);
}

.pager a {
  padding: 0.6rem 0.9rem;
  border: 1px solid var(--border);
  border-radius: 0.5rem;
  text-decoration: none;
  color: var(--text);
  background: var(--bg-subtle);
}

.pager a:hover { border-color: var(--accent); color: var(--accent); }

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
  margin: 1rem 0 1.5rem;
}

.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr));
  gap: 1rem;
}

.doc-card {
  border: 1px solid var(--border);
  border-radius: 0.65rem;
  padding: 1rem 1.15rem;
  background: var(--bg-subtle);
}

.doc-card h3 { margin: 0 0 0.4rem; font-size: 1.05rem; }
.doc-card p { margin: 0 0 0.75rem; color: var(--text-muted); font-size: 0.9rem; }

.empty-state {
  border: 1px dashed var(--border);
  border-radius: 0.65rem;
  padding: 2rem;
  text-align: center;
  color: var(--text-muted);
}

.mcp-banner {
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: 0.65rem;
  padding: 0.9rem 1.1rem;
  margin: 1rem 0 1.5rem;
  font-size: 0.9rem;
}

.site-footer {
  border-top: 1px solid var(--border);
  padding: 1rem 1.25rem;
  text-align: center;
  font-size: 0.82rem;
  color: var(--text-muted);
}

@media (max-width: 1024px) {
  .layout { grid-template-columns: 15rem minmax(0, 1fr); }
  .toc { display: none; }
}

@media (max-width: 768px) {
  .layout { grid-template-columns: 1fr; }
  .sidebar { border-right: none; border-bottom: 1px solid var(--border); padding-right: 0; padding-bottom: 1rem; }
}
`;
