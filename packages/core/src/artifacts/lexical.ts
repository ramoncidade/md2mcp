import {
  ARTIFACT_FORMAT_VERSION,
  type LexicalIndex,
  type LexicalIndexDocument,
  type LexicalPosting,
} from "./types.js";

export const FIELD_MASK_BODY = 1;
export const FIELD_MASK_HEADING = 2;
export const FIELD_MASK_TAG = 4;
export const FIELD_MASK_TITLE = 8;

const MAX_TOKEN_LENGTH = 64;

/**
 * Deterministic Unicode-aware lexical tokenizer (NFKD diacritic folding +
 * lowercase alphanumeric token splitting). Works identically in Node.js,
 * Cloudflare Workers, and browsers without external dependencies.
 */
export function tokenizeLexicalText(text: string): string[] {
  const folded = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  const matches = folded.match(/[a-z0-9]+/g);
  if (!matches) {
    return [];
  }

  const tokens: string[] = [];
  for (const token of matches) {
    if (token.length >= 2 && token.length <= MAX_TOKEN_LENGTH) {
      tokens.push(token);
    }
  }
  return tokens;
}

export interface LexicalBuildInputDocument {
  readonly id: string;
  readonly uri: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly tags: readonly string[];
  readonly lang: string;
  readonly version: string;
  readonly headings: readonly string[];
  readonly plainText: string;
}

/**
 * Builds a compact, deterministic inverted lexical index from normalized documents.
 */
export function buildLexicalIndex(
  buildHash: string,
  inputs: readonly LexicalBuildInputDocument[]
): LexicalIndex {
  const indexDocs: LexicalIndexDocument[] = [];
  const postingsMap = new Map<string, Map<number, { tf: number; mask: number }>>();
  let totalTokens = 0;

  for (let docIdx = 0; docIdx < inputs.length; docIdx += 1) {
    const doc = inputs[docIdx]!;
    const bodyTokens = tokenizeLexicalText(doc.plainText);
    const titleTokens = tokenizeLexicalText(doc.title);
    const headingTokens = tokenizeLexicalText(doc.headings.join(" "));
    const tagTokens = tokenizeLexicalText(doc.tags.join(" "));

    const tokenCount = bodyTokens.length + titleTokens.length;
    totalTokens += tokenCount;

    const excerptSource =
      doc.description ||
      doc.plainText.replace(/\s+/g, " ").trim().slice(0, 220);

    indexDocs.push({
      id: doc.id,
      uri: doc.uri,
      title: doc.title,
      description: doc.description,
      category: doc.category,
      tags: [...doc.tags],
      lang: doc.lang,
      version: doc.version,
      tokenCount,
      excerpt: excerptSource,
    });

    const recordTokens = (tokens: readonly string[], mask: number): void => {
      for (const term of tokens) {
        let docMap = postingsMap.get(term);
        if (!docMap) {
          docMap = new Map();
          postingsMap.set(term, docMap);
        }
        const existing = docMap.get(docIdx);
        if (existing) {
          existing.tf += 1;
          existing.mask |= mask;
        } else {
          docMap.set(docIdx, { tf: 1, mask });
        }
      }
    };

    recordTokens(bodyTokens, FIELD_MASK_BODY);
    recordTokens(headingTokens, FIELD_MASK_HEADING);
    recordTokens(tagTokens, FIELD_MASK_TAG);
    recordTokens(titleTokens, FIELD_MASK_TITLE);
  }

  const sortedTerms = Array.from(postingsMap.keys()).sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0
  );

  const terms: Record<string, LexicalPosting[]> = {};
  for (const term of sortedTerms) {
    const docMap = postingsMap.get(term)!;
    const docIndices = Array.from(docMap.keys()).sort((a, b) => a - b);
    terms[term] = docIndices.map((docIdx) => {
      const entry = docMap.get(docIdx)!;
      return [docIdx, entry.tf, entry.mask] as const;
    });
  }

  const totalDocuments = indexDocs.length;
  const avgDocLength =
    totalDocuments > 0
      ? Math.round((totalTokens / totalDocuments) * 100) / 100
      : 0;

  return {
    formatVersion: ARTIFACT_FORMAT_VERSION,
    buildHash,
    totalDocuments,
    avgDocLength,
    documents: indexDocs,
    terms,
  };
}

export interface LexicalSearchOptions {
  readonly category?: string;
  readonly tag?: string;
  readonly lang?: string;
  readonly limit?: number;
  readonly offset?: number;
}

export interface LexicalSearchHit {
  readonly id: string;
  readonly uri: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly tags: readonly string[];
  readonly lang: string;
  readonly version: string;
  readonly excerpt: string;
  readonly score: number;
  readonly matchedTerms: readonly string[];
}

export interface LexicalSearchResult {
  readonly query: string;
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
  readonly hasMore: boolean;
  readonly results: readonly LexicalSearchHit[];
}

/**
 * Deterministic BM25-inspired lexical search over a pre-built static index.
 * Supports exact and prefix matching, field boosts (title/tag/heading/body),
 * metadata filters, and pagination with zero external dependencies.
 */
export function searchLexicalIndex(
  index: LexicalIndex,
  rawQuery: string,
  options: LexicalSearchOptions = {}
): LexicalSearchResult {
  const limit = Math.max(1, Math.min(options.limit ?? 10, 50));
  const offset = Math.max(0, options.offset ?? 0);
  const queryTerms = Array.from(new Set(tokenizeLexicalText(rawQuery)));

  if (queryTerms.length === 0 || index.totalDocuments === 0) {
    return {
      query: rawQuery,
      total: 0,
      limit,
      offset,
      hasMore: false,
      results: [],
    };
  }

  const allIndexTerms = Object.keys(index.terms);
  const scores = new Map<number, { score: number; matched: Set<string> }>();
  const avgLen = Math.max(index.avgDocLength, 1);
  const k1 = 1.2;
  const b = 0.75;

  for (const qTerm of queryTerms) {
    const matchedKeys: Array<{ key: string; exact: boolean }> = [];
    if (Object.prototype.hasOwnProperty.call(index.terms, qTerm)) {
      matchedKeys.push({ key: qTerm, exact: true });
    }
    if (qTerm.length >= 3) {
      for (const candidate of allIndexTerms) {
        if (candidate !== qTerm && candidate.startsWith(qTerm)) {
          matchedKeys.push({ key: candidate, exact: false });
          if (matchedKeys.length >= 12) {
            break;
          }
        }
      }
    }

    for (const { key, exact } of matchedKeys) {
      const postings = index.terms[key];
      if (!postings || postings.length === 0) {
        continue;
      }

      const idf = Math.log(
        1 + (index.totalDocuments - postings.length + 0.5) / (postings.length + 0.5)
      );
      const matchMultiplier = exact ? 1.0 : 0.65;

      for (const [docIdx, tf, mask] of postings) {
        const doc = index.documents[docIdx];
        if (!doc) {
          continue;
        }
        if (options.category && doc.category !== options.category) {
          continue;
        }
        if (options.tag && !doc.tags.includes(options.tag)) {
          continue;
        }
        if (options.lang && doc.lang !== options.lang) {
          continue;
        }

        const normTf =
          (tf * (k1 + 1)) /
          (tf + k1 * (1 - b + b * (Math.max(doc.tokenCount, 1) / avgLen)));

        let fieldBoost = 1.0;
        if (mask & FIELD_MASK_TITLE) fieldBoost += 3.0;
        if (mask & FIELD_MASK_TAG) fieldBoost += 2.0;
        if (mask & FIELD_MASK_HEADING) fieldBoost += 1.5;

        const delta = idf * normTf * fieldBoost * matchMultiplier;
        const acc = scores.get(docIdx);
        if (acc) {
          acc.score += delta;
          acc.matched.add(qTerm);
        } else {
          scores.set(docIdx, { score: delta, matched: new Set([qTerm]) });
        }
      }
    }
  }

  const ranked: LexicalSearchHit[] = [];
  for (const [docIdx, entry] of scores.entries()) {
    const doc = index.documents[docIdx]!;
    // Reward multi-term coverage
    const coverageBoost = 1 + (entry.matched.size / queryTerms.length) * 0.5;
    const finalScore = Math.round(entry.score * coverageBoost * 1000) / 1000;
    ranked.push({
      id: doc.id,
      uri: doc.uri,
      title: doc.title,
      description: doc.description,
      category: doc.category,
      tags: doc.tags,
      lang: doc.lang,
      version: doc.version,
      excerpt: doc.excerpt,
      score: finalScore,
      matchedTerms: Array.from(entry.matched).sort(),
    });
  }

  ranked.sort((a, bHit) => {
    if (bHit.score !== a.score) {
      return bHit.score - a.score;
    }
    return a.id < bHit.id ? -1 : a.id > bHit.id ? 1 : 0;
  });

  const page = ranked.slice(offset, offset + limit);
  return {
    query: rawQuery,
    total: ranked.length,
    limit,
    offset,
    hasMore: offset + page.length < ranked.length,
    results: page,
  };
}
