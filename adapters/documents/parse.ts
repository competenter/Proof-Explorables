// Document parsing. Every file becomes exactly one CanonicalDocument
// whose canonical_text is produced by the frozen pipeline:
//   decode bytes → format adapter → C(whole text) → structure extraction → freeze
// Promise only what the parser delivers; malformed input fails honestly.

import type { CanonicalDocument, SourceFormat, StructureNode } from "../../core/domain/index.js";
import { documentId } from "../../core/domain/index.js";
import { canonicalize, sha256Bytes } from "../../core/provenance/canonicalize.js";

export const PARSER_VERSIONS: Record<SourceFormat, string> = {
  markdown: "md-house@1.0.0",
  txt: "txt-house@1.0.0",
  docx: "mammoth",
  pdf: "unpdf",
};

export class ParseFailure extends Error {
  constructor(
    message: string,
    public readonly reason:
      | "unreadable"
      | "unsupported_format"
      | "empty"
      | "encrypted"
      | "no_text_layer",
  ) {
    super(`[proof:parse] ${message}`);
    this.name = "ParseFailure";
  }
}

export interface RawFile {
  fileName: string;
  bytes: Uint8Array;
}

export function detectFormat(fileName: string): SourceFormat {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "markdown";
  if (lower.endsWith(".txt")) return "txt";
  if (lower.endsWith(".docx")) return "docx";
  if (lower.endsWith(".pdf")) return "pdf";
  throw new ParseFailure(`unsupported file format: ${fileName}`, "unsupported_format");
}

interface RawParse {
  /** text AFTER canonicalization — this becomes canonical_text */
  text: string;
  /** heading markers BEFORE canonicalization, positions in raw text */
  headings: { level: 1 | 2 | 3; title: string; rawStart: number; rawEnd: number }[];
  /** page boundaries BEFORE canonicalization: [start,end) raw ranges */
  pages: { number: number; rawStart: number; rawEnd: number }[];
  notes: string[];
}

/**
 * Markdown adapter: decodes MD syntax to plain text lines before
 * canonicalization (format adapter). Heading markers (##), list ordinals
 * ("1. "), and [Source X] tags are stripped; heading TITLES remain as lines
 * and feed the structure tree.
 */
function parseMarkdown(raw: string): RawParse {
  const lines = raw.split("\n");
  const headings: RawParse["headings"] = [];
  const cleaned: string[] = [];
  let offset = 0;
  for (const line of lines) {
    const hm = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    let out = line;
    if (hm && hm[1] !== undefined && hm[2] !== undefined) {
      const level = hm[1].length as 1 | 2 | 3;
      const title = hm[2].replace(/^\d+(?:\.\d+)*\.?\s+/, ""); // strip "2.1 " ordinal
      headings.push({ level, title, rawStart: offset, rawEnd: offset + title.length });
      out = title;
    } else {
      const lm = /^\s*\d+\.\s+(.*)$/.exec(line); // ordered list item
      if (lm && lm[1] !== undefined) out = lm[1];
    }
    out = out.replace(/\s*\[Source [A-Z]\]\s*/g, " ").replace(/\s*\[no source\]\s*/gi, " ").trimEnd();
    cleaned.push(out);
    offset += out.length + 1; // +1 for the join \n
  }
  return { text: cleaned.join("\n"), headings, pages: [], notes: [] };
}

function parseTxt(raw: string): RawParse {
  return { text: raw, headings: [], pages: [], notes: [] };
}

/**
 * Line-wise canonicalization for structured text (MD/TXT): C() each line,
 * drop lines that become empty, join with \n. Deterministic; ONE canonicalize
 * function; map[canonIndex] = rawIndex preserved via per-line offsets.
 */
function canonicalLineMap(raw: string): { canon: string; map: number[] } {
  const rawLines = raw.split("\n");
  const canonLines: string[] = [];
  const map: number[] = [];
  let rawOffset = 0;
  for (const line of rawLines) {
    const c = canonicalize(line);
    if (c.length > 0) {
      // The "\n" joiner between kept lines is a canonical character too: map it
      // to the raw newline before this line so map.length === canon.length.
      // Without it every structure offset drifted by the number of preceding lines.
      if (canonLines.length > 0) map.push(rawOffset - 1);
      for (let i = 0; i < c.length; i++) map.push(rawOffset + Math.min(i, line.length - 1));
      canonLines.push(c);
    }
    rawOffset += line.length + 1;
  }
  return { canon: canonLines.join("\n"), map };
}

function buildStructure(
  headings: RawParse["headings"],
  pages: RawParse["pages"],
  map: number[],
): { structure: StructureNode[]; hasSections: boolean; hasPages: boolean } {
  const toCanon = (rawIdx: number): number => {
    // binary search: largest map index ≤ rawIdx
    let lo = 0;
    let hi = map.length - 1;
    let res = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((map[mid] ?? 0) <= rawIdx) {
        res = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return res < 0 ? 0 : res;
  };

  const structure: StructureNode[] = [];

  // Pages as top-level "p.N" nodes when available (PDF).
  if (pages.length > 0) {
    for (const p of pages) {
      const cs = toCanon(p.rawStart);
      const ce = toCanon(p.rawEnd);
      structure.push({
        level: 1,
        ordinal: `p.${p.number}`,
        title: `Page ${p.number}`,
        char_start: cs,
        char_end: ce,
        children: [],
      });
    }
    return { structure, hasSections: false, hasPages: true };
  }

  // Headings → ordinal tree (MD/DOCX). Compute ordinals by nesting level.
  if (headings.length > 0) {
    const counters = [0, 0, 0];
    const stack: { level: 1 | 2 | 3; ordinal: string; node: StructureNode }[] = [];
    for (const h of headings) {
      counters[h.level - 1] = (counters[h.level - 1] ?? 0) + 1;
      for (let l = h.level; l < 3; l++) counters[l] = 0;
      const ordinal = counters.slice(0, h.level).filter((c) => c > 0).join(".");
      const node: StructureNode = {
        level: h.level,
        ordinal,
        title: h.title,
        char_start: toCanon(h.rawStart),
        char_end: 0, // set below (extends to next heading or EOF)
        children: [],
      };
      while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) >= h.level) stack.pop();
      const parent = stack[stack.length - 1];
      if (parent) parent.node.children.push(node);
      else structure.push(node);
      stack.push({ level: h.level, ordinal, node });
    }
    // char_end: each heading's node extends to the next heading at same-or-higher level, or EOF
    const flat: StructureNode[] = [];
    const collect = (n: StructureNode) => {
      flat.push(n);
      n.children.forEach(collect);
    };
    structure.forEach(collect);
    const sorted = [...flat].sort((a, b) => a.char_start - b.char_start);
    for (let i = 0; i < sorted.length; i++) {
      const node = sorted[i]!;
      const next = sorted[i + 1];
      node.char_end = next ? next.char_start : map.length > 0 ? map.length : 0;
    }
    return { structure, hasSections: true, hasPages: false };
  }

  return { structure: [], hasSections: false, hasPages: false };
}

export interface ParseOptions {
  role: "audited" | "source";
  source_id?: string | null;
  display_name?: string;
}

export async function parseDocument(
  file: RawFile,
  opts: ParseOptions,
): Promise<CanonicalDocument> {
  const format = detectFormat(file.fileName);
  const raw = new TextDecoder("utf-8", { fatal: false }).decode(file.bytes);
  if (raw.trim().length === 0) {
    throw new ParseFailure(`file ${file.fileName} is empty`, "empty");
  }

  let parsed: RawParse;
  if (format === "markdown") {
    parsed = parseMarkdown(raw);
  } else if (format === "txt") {
    parsed = parseTxt(raw);
  } else if (format === "docx") {
    parsed = await parseDocx(file.bytes);
  } else {
    parsed = await parsePdf(file.bytes);
  }

  // The format adapter preserves line structure for MD/TXT: C() is applied
  // line-wise (deterministic, same frozen pipeline) and non-empty lines are
  // joined with \n so structure extraction and sentence splitting operate on
  // real boundaries. Char offsets remain stable into canonical_text.
  const { canon, map } = canonicalLineMap(parsed.text);
  const { structure, hasSections, hasPages } = buildStructure(parsed.headings, parsed.pages, map);

  const coarse = !hasSections && !hasPages;
  const locators_enabled: CanonicalDocument["locators_enabled"] = [];
  if (hasPages) locators_enabled.push("paged");
  if (hasSections) locators_enabled.push("flat");
  if (coarse) locators_enabled.push("coarse");
  locators_enabled.push("flat"); // char-offset locators always available

  return {
    document_id: documentId(sha256Bytes(file.bytes)),
    role: opts.role,
    source_id: opts.source_id ?? null,
    display_name: opts.display_name ?? file.fileName,
    format,
    canonical_text: canon,
    structure,
    locators_enabled,
    content_hash: sha256Bytes(file.bytes),
    parse_meta: {
      parser: PARSER_VERSIONS[format],
      parsed_at: new Date().toISOString(),
      coarse_fallback: coarse,
      notes: parsed.notes,
    },
  };
}

async function parseDocx(bytes: Uint8Array): Promise<RawParse> {
  let html: string;
  let messageCount = 0;
  try {
    const mammoth = await import("mammoth");
    const result = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) });
    html = result.value;
    messageCount = result.messages.length;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new ParseFailure(`DOCX parse failed: ${msg}`, "unreadable");
  }
  const notes: string[] = [];
  if (messageCount > 0) {
    notes.push(`mammoth: ${messageCount} conversion message(s)`);
  }
  // Extract headings and paragraph text from the HTML in document order.
  // NOTE: the backreference must bind the TAG NAME group, so group 1 is the tag
  // and group 2 is the inner HTML: <p>x</p>, <h1>y</h1>, <li>z</li>, or <br/>.
  const headings: RawParse["headings"] = [];
  const parts: string[] = [];
  let rawOffset = 0;
  const tagRe = /<(h[1-3]|p|li)[^>]*>([\s\S]*?)<\/\1>|<br\s*\/?>/g;
  let m: RegExpExecArray | null;
  let cursor = 0;
  let current = "";
  const flush = () => {
    if (current.length > 0) {
      parts.push(current);
      rawOffset += current.length + 1;
      current = "";
    }
  };
  while ((m = tagRe.exec(html)) !== null) {
    // Any text between matches belongs to the current paragraph.
    const between = html.slice(cursor, m.index).replace(/<[^>]+>/g, "");
    if (between) current += decodeEntities(between);
    cursor = m.index + m[0].length;
    const tag = m[1];
    if (tag === undefined) continue; // <br/>
    const inner = decodeEntities((m[2] ?? "").replace(/<[^>]+>/g, "")).trim();
    if (inner.length === 0) continue;
    flush();
    parts.push(inner);
    rawOffset += inner.length + 1;
    if (tag.startsWith("h")) {
      const level = Number(tag[1]) as 1 | 2 | 3;
      headings.push({ level, title: inner, rawStart: rawOffset - inner.length - 1, rawEnd: rawOffset - 1 });
    }
  }
  const tail = html.slice(cursor).replace(/<[^>]+>/g, "");
  if (tail.trim()) {
    current += decodeEntities(tail);
  }
  flush();
  if (parts.length === 0) throw new ParseFailure("DOCX contained no extractable text", "empty");
  return { text: parts.join("\n"), headings, pages: [], notes };
}

function decodeEntities(s: string): string {
  return s
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&nbsp;", " ");
}

interface UnpdfLike {
  extractText: (data: Uint8Array) => Promise<{ totalPages: number; text: string[] }>;
}

async function parsePdf(bytes: Uint8Array): Promise<RawParse> {
  let mod: unknown;
  try {
    mod = await import("unpdf");
  } catch {
    throw new ParseFailure("PDF parser unavailable", "unreadable");
  }
  const unpdf = (mod as { extractText?: UnpdfLike["extractText"] }) ?? {};
  if (typeof unpdf.extractText !== "function") {
    throw new ParseFailure("PDF parser unavailable", "unreadable");
  }
  let pages: string[];
  try {
    const res = await unpdf.extractText(bytes);
    pages = res.text;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/encrypt|password/i.test(msg)) throw new ParseFailure("PDF is encrypted", "encrypted");
    throw new ParseFailure(`PDF parse failed: ${msg}`, "no_text_layer");
  }
  if (pages.length === 0 || pages.every((p) => p.trim().length === 0)) {
    throw new ParseFailure("PDF has no extractable text layer (scanned?)", "no_text_layer");
  }
  const notes: string[] = [];
  const pageRanges: RawParse["pages"] = [];
  let rawOffset = 0;
  const textParts: string[] = [];
  pages.forEach((pageText, i) => {
    const start = rawOffset;
    textParts.push(pageText);
    rawOffset += pageText.length + 1; // joined with \n
    pageRanges.push({ number: i + 1, rawStart: start, rawEnd: rawOffset - 1 });
  });
  return { text: textParts.join("\n"), headings: [], pages: pageRanges, notes };
}
