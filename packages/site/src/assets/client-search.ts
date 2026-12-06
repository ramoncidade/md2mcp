/**
 * Zero-dependency browser script powering client-side lexical search over the
 * static `index.json` artifact and category/tag filtering on the home page.
 * Works fully offline once loaded, with no backend API calls.
 */
export const CLIENT_SEARCH_JS = `(function () {
  "use strict";

  var FIELD_HEADING = 2;
  var FIELD_TAG = 4;
  var FIELD_TITLE = 8;

  function tokenize(text) {
    var folded = String(text || "")
      .normalize("NFKD")
      .replace(/[\\u0300-\\u036f]/g, "")
      .toLowerCase();
    var matches = folded.match(/[a-z0-9]+/g);
    if (!matches) return [];
    var out = [];
    for (var i = 0; i < matches.length; i++) {
      if (matches[i].length >= 2 && matches[i].length <= 64) {
        out.push(matches[i]);
      }
    }
    return out;
  }

  function searchIndex(index, query, limit) {
    var qTerms = Array.from(new Set(tokenize(query)));
    if (!index || qTerms.length === 0 || !index.totalDocuments) return [];
    var allKeys = Object.keys(index.terms || {});
    var scores = new Map();
    var avgLen = Math.max(index.avgDocLength || 1, 1);
    var k1 = 1.2;
    var b = 0.75;

    for (var t = 0; t < qTerms.length; t++) {
      var qTerm = qTerms[t];
      var matchedKeys = [];
      if (Object.prototype.hasOwnProperty.call(index.terms, qTerm)) {
        matchedKeys.push({ key: qTerm, exact: true });
      }
      if (qTerm.length >= 3) {
        for (var k = 0; k < allKeys.length; k++) {
          var cand = allKeys[k];
          if (cand !== qTerm && cand.indexOf(qTerm) === 0) {
            matchedKeys.push({ key: cand, exact: false });
            if (matchedKeys.length >= 12) break;
          }
        }
      }

      for (var m = 0; m < matchedKeys.length; m++) {
        var postings = index.terms[matchedKeys[m].key];
        if (!postings || postings.length === 0) continue;
        var idf = Math.log(1 + (index.totalDocuments - postings.length + 0.5) / (postings.length + 0.5));
        var mult = matchedKeys[m].exact ? 1.0 : 0.65;

        for (var p = 0; p < postings.length; p++) {
          var docIdx = postings[p][0];
          var tf = postings[p][1];
          var mask = postings[p][2];
          var doc = index.documents[docIdx];
          if (!doc) continue;

          var normTf = (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (Math.max(doc.tokenCount || 1, 1) / avgLen)));
          var boost = 1.0;
          if (mask & FIELD_TITLE) boost += 3.0;
          if (mask & FIELD_TAG) boost += 2.0;
          if (mask & FIELD_HEADING) boost += 1.5;

          var delta = idf * normTf * boost * mult;
          var acc = scores.get(docIdx);
          if (acc) {
            acc.score += delta;
            acc.matched.add(qTerm);
          } else {
            var set = new Set();
            set.add(qTerm);
            scores.set(docIdx, { score: delta, matched: set });
          }
        }
      }
    }

    var hits = [];
    scores.forEach(function (entry, docIdx) {
      var doc = index.documents[docIdx];
      var coverage = 1 + (entry.matched.size / qTerms.length) * 0.5;
      hits.push({ doc: doc, score: entry.score * coverage });
    });

    hits.sort(function (a, bHit) {
      if (bHit.score !== a.score) return bHit.score - a.score;
      return a.doc.id < bHit.doc.id ? -1 : a.doc.id > bHit.doc.id ? 1 : 0;
    });

    return hits.slice(0, limit || 10).map(function (h) { return h.doc; });
  }

  function escapeText(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function init() {
    var basePath = document.documentElement.getAttribute("data-base-path") || "/";
    var input = document.getElementById("md2mcp-search-input");
    var resultsEl = document.getElementById("md2mcp-search-results");
    var cachedIndex = null;

    function loadIndex() {
      if (cachedIndex) return Promise.resolve(cachedIndex);
      if (window.__MD2MCP_INDEX__) {
        cachedIndex = window.__MD2MCP_INDEX__;
        return Promise.resolve(cachedIndex);
      }
      return fetch(basePath + "index.json")
        .then(function (r) { return r.json(); })
        .then(function (data) {
          cachedIndex = data;
          return data;
        });
    }

    if (input && resultsEl) {
      input.addEventListener("input", function () {
        var q = input.value.trim();
        if (!q) {
          resultsEl.hidden = true;
          resultsEl.innerHTML = "";
          return;
        }
        loadIndex().then(function (idx) {
          var hits = searchIndex(idx, q, 10);
          resultsEl.hidden = false;
          if (hits.length === 0) {
            resultsEl.innerHTML = '<div class="search-result-meta">No matching documents found.</div>';
            return;
          }
          resultsEl.innerHTML = hits
            .map(function (doc) {
              return (
                '<a class="search-result-item" href="' +
                escapeText(basePath + "docs/" + doc.id + "/") +
                '">' +
                '<span class="search-result-title">' +
                escapeText(doc.title) +
                "</span>" +
                '<span class="search-result-meta">' +
                escapeText(doc.category + " · " + (doc.excerpt || doc.uri)) +
                "</span></a>"
              );
            })
            .join("");
        }).catch(function () {
          resultsEl.hidden = false;
          resultsEl.innerHTML = '<div class="search-result-meta">Search index unavailable.</div>';
        });
      });

      document.addEventListener("keydown", function (ev) {
        if (ev.key === "/" && document.activeElement !== input && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) {
          ev.preventDefault();
          input.focus();
        } else if (ev.key === "Escape" && document.activeElement === input) {
          input.value = "";
          resultsEl.hidden = true;
          resultsEl.innerHTML = "";
          input.blur();
        }
      });
    }

    // Category / tag client-side filters on home page
    var filterButtons = document.querySelectorAll("[data-filter-type]");
    var cards = document.querySelectorAll("[data-doc-card]");
    var emptyNotice = document.getElementById("md2mcp-filter-empty");
    var activeCategory = "all";
    var activeTag = "all";

    function applyFilters() {
      if (cards.length === 0) return;
      var visible = 0;
      cards.forEach(function (card) {
        var cat = card.getAttribute("data-category") || "";
        var tags = (card.getAttribute("data-tags") || "").split(",").filter(Boolean);
        var matchCat = activeCategory === "all" || cat === activeCategory;
        var matchTag = activeTag === "all" || tags.indexOf(activeTag) !== -1;
        var show = matchCat && matchTag;
        card.hidden = !show;
        if (show) visible++;
      });
      if (emptyNotice) {
        emptyNotice.hidden = visible > 0;
      }
    }

    filterButtons.forEach(function (btn) {
      btn.addEventListener("click", function () {
        var type = btn.getAttribute("data-filter-type");
        var val = btn.getAttribute("data-filter-value") || "all";
        if (type === "category") activeCategory = val;
        if (type === "tag") activeTag = val;
        filterButtons.forEach(function (other) {
          if (other.getAttribute("data-filter-type") === type) {
            other.setAttribute("aria-pressed", other === btn ? "true" : "false");
          }
        });
        applyFilters();
      });
    });
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { tokenize: tokenize, searchIndex: searchIndex };
  } else if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }
  }
})();
`;
