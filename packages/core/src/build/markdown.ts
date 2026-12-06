import MarkdownIt from "markdown-it";
import type { DocumentHeading } from "../artifacts/types.js";
import { sanitizeMetadataText, slugifySegment } from "../ingestion/ids.js";

const mdParser = new MarkdownIt({
  html: false,
  linkify: false,
  typographer: false,
});

export interface ExtractedMarkdownStructure {
  readonly normalizedMarkdown: string;
  readonly headings: readonly DocumentHeading[];
  readonly firstH1?: string;
  readonly firstParagraph?: string;
  readonly plainText: string;
  readonly wordCount: number;
}

/**
 * Safely parses Markdown tokens (without executing HTML or code) to extract
 * headings with unique deterministic slugs, plain text for lexical indexing,
 * word count, and fallback title/description candidates.
 */
export function extractMarkdownStructure(body: string): ExtractedMarkdownStructure {
  const normalizedMarkdown = body
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();

  if (!normalizedMarkdown) {
    return {
      normalizedMarkdown: "",
      headings: [],
      plainText: "",
      wordCount: 0,
    };
  }

  const tokens = mdParser.parse(normalizedMarkdown, {});
  const headings: DocumentHeading[] = [];
  const slugCounts = new Map<string, number>();
  const plainChunks: string[] = [];

  let firstH1: string | undefined;
  let firstParagraph: string | undefined;
  let inHeadingDepth: (1 | 2 | 3 | 4 | 5 | 6) | null = null;
  let inParagraph = false;

  for (const token of tokens) {
    if (token.type === "heading_open") {
      const level = Number(token.tag.slice(1));
      if (level >= 1 && level <= 6) {
        inHeadingDepth = level as 1 | 2 | 3 | 4 | 5 | 6;
      }
      continue;
    }

    if (token.type === "heading_close") {
      inHeadingDepth = null;
      continue;
    }

    if (token.type === "paragraph_open") {
      inParagraph = true;
      continue;
    }

    if (token.type === "paragraph_close") {
      inParagraph = false;
      continue;
    }

    if (token.type === "fence" || token.type === "code_block") {
      const codeText = token.content.trim();
      if (codeText) {
        plainChunks.push(codeText);
      }
      continue;
    }

    if (token.type === "inline" && token.children) {
      const textParts: string[] = [];
      for (const child of token.children) {
        if (
          child.type === "text" ||
          child.type === "code_inline"
        ) {
          textParts.push(child.content);
        } else if (child.type === "softbreak" || child.type === "hardbreak") {
          textParts.push(" ");
        } else if (child.type === "image" && child.content) {
          textParts.push(child.content);
        }
      }

      const inlineText = sanitizeMetadataText(textParts.join(""), 2000);
      if (inlineText) {
        plainChunks.push(inlineText);
      }

      if (inHeadingDepth !== null && inlineText) {
        const baseSlug = slugifySegment(inlineText) || "section";
        const count = slugCounts.get(baseSlug) ?? 0;
        slugCounts.set(baseSlug, count + 1);
        const slug = count === 0 ? baseSlug : `${baseSlug}-${count + 1}`;
        headings.push({
          depth: inHeadingDepth,
          text: sanitizeMetadataText(inlineText, 200),
          slug,
        });
        if (inHeadingDepth === 1 && !firstH1) {
          firstH1 = sanitizeMetadataText(inlineText, 200);
        }
      } else if (inParagraph && !firstParagraph && inlineText) {
        firstParagraph = sanitizeMetadataText(inlineText, 500);
      }
    }
  }

  const plainText = plainChunks.join("\n").trim();
  const wordCount = plainText
    ? plainText.split(/\s+/).filter(Boolean).length
    : 0;

  return {
    normalizedMarkdown,
    headings,
    ...(firstH1 ? { firstH1 } : {}),
    ...(firstParagraph ? { firstParagraph } : {}),
    plainText,
    wordCount,
  };
}
