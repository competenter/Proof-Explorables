// Deterministic span capture + quarantine state machine.
// EvidenceSpan exists only after mechanical capture + hash verification.
// Quarantine is terminal; recovery = re-capture from source bytes.

import type { CanonicalDocument, EvidenceSpan, Locator, Source, Verdict } from "../domain/index.js";
import { evidenceId } from "../domain/index.js";
import { canonicalize, quoteHash } from "./canonicalize.js";

export interface CaptureRequest {
  claim_id: string;
  source: Source;
  /** 0-based offsets into the source's canonical_text */
  char_start: number;
  char_end: number;
  /** proposed quote — must C()-equal the actual slice or the span dies */
  proposed_quote: string;
  retrieval: { method: string; score: number; rank: number };
  capture_method: "exhaustive_scan" | "ai_proposed";
  captured_at: string;
}

export interface CaptureOutcome {
  span: EvidenceSpan | null;
  quarantine:
    | { code: "quote_mismatch" | "locator_unresolvable" | "source_missing" | "parse_drift"; detail: string }
    | null;
}

/** Module-level allocator: evidence IDs are stable within a run. */
let spanCounter = 0;
export function resetSpanAllocator(startAt = 1): void {
  spanCounter = startAt - 1;
}
function nextSpanId(): string {
  return evidenceId(++spanCounter);
}

/**
 * Capture procedure, in order:
 * 1. source present? else source_missing
 * 2. offsets in range? else locator_unresolvable
 * 3. C(actual) === C(proposed)? else quote_mismatch (whitespace tolerated, content not)
 * 4. parse-cache freshness checked by the caller (parse_drift)
 * On success: quote = ACTUAL source bytes (never the proposal), hash computed, verified.
 */
export function captureSpan(req: CaptureRequest, expectedEvidenceId?: string): CaptureOutcome {
  if (req.source == null || !req.source.source_id) {
    return {
      span: null,
      quarantine: { code: "source_missing", detail: "source not in corpus" },
    };
  }
  const text = req.source.document.canonical_text;
  if (
    !Number.isInteger(req.char_start) ||
    !Number.isInteger(req.char_end) ||
    req.char_start < 0 ||
    req.char_end > text.length ||
    req.char_start > req.char_end
  ) {
    return {
      span: null,
      quarantine: {
        code: "locator_unresolvable",
        detail: `offsets ${req.char_start}..${req.char_end} do not resolve in ${req.source.source_id} (len ${text.length})`,
      },
    };
  }
  const actual = text.slice(req.char_start, req.char_end);
  if (canonicalize(actual) !== canonicalize(req.proposed_quote)) {
    return {
      span: null,
      quarantine: {
        code: "quote_mismatch",
        detail: "proposed quote does not re-anchor to source bytes (C-equality failed)",
      },
    };
  }
  const evidence_id = expectedEvidenceId ?? nextSpanId();
  const span: EvidenceSpan = {
    evidence_id,
    claim_id: req.claim_id,
    source_id: req.source.source_id,
    source_title: req.source.title,
    locator: locate(req.source.document, req.char_start, req.char_end),
    quote: actual,
    quote_hash: quoteHash(actual),
    provenance_status: "verified",
    provenance_error: null,
    retrieval: { ...req.retrieval },
    capture_meta: {
      captured_at: req.captured_at,
      capture_method: req.capture_method,
    },
    verification_state: null,
  };
  return { span, quarantine: null };
}

/** Render-time re-verification: recompute hash over canonical bytes. */
export function reverifySpan(source: Source, span: EvidenceSpan): boolean {
  if (span.source_id !== source.source_id) return false;
  const { char_start, char_end } = span.locator;
  if (char_start < 0 || char_end > source.document.canonical_text.length) return false;
  const actual = source.document.canonical_text.slice(char_start, char_end);
  return quoteHash(actual) === span.quote_hash;
}

/** Quarantine is terminal — no flag flips. */
export function quarantineSpan(
  partial: Omit<EvidenceSpan, "provenance_status" | "provenance_error">,
  code: "quote_mismatch" | "locator_unresolvable" | "source_missing" | "parse_drift",
  detail: string,
): EvidenceSpan {
  return {
    ...partial,
    provenance_status: "quarantined",
    provenance_error: { code, detail },
  };
}

/** Paragraph blocks in a canonical text: separated by blank-line runs (frozen at parse). */
export function paragraphSpans(text: string): { index: number; start: number; end: number }[] {
  const paras: { index: number; start: number; end: number }[] = [];
  const re = /[^\n]+(?:\n(?!\n)[^\n]+)*/g;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = re.exec(text)) !== null) {
    const raw = m[0];
    if (raw.trim().length === 0) continue;
    paras.push({ index: idx++, start: m.index, end: m.index + raw.length });
  }
  return paras;
}

/**
 * Locate offsets inside a CanonicalDocument:
 * - page: set only when the parser recorded page nodes ("p.N")
 * - section: deepest containing structure node ordinal
 * - para_index: paragraph ordinal
 * Char offsets remain authoritative; page/section/para are display metadata.
 */
export function locate(doc: CanonicalDocument, char_start: number, char_end: number): Locator {
  // deepest containing structure node
  let section: string | null = null;
  let page: number | null = null;
  let bestSize = Number.POSITIVE_INFINITY;
  const walk = (nodes: CanonicalDocument["structure"]) => {
    for (const node of nodes) {
      if (node.char_start <= char_start && char_end <= node.char_end) {
        const size = node.char_end - node.char_start;
        const pageMatch = /^p\.(\d+)$/.exec(node.ordinal);
        if (pageMatch) {
          const p = Number(pageMatch[1]);
          if (page === null || size < bestSize) page = p;
        } else if (size < bestSize) {
          bestSize = size;
          section = node.ordinal;
        }
      }
      walk(node.children);
    }
  };
  walk(doc.structure);

  // paragraph index
  let paraIndex: number | null = null;
  for (const p of paragraphSpans(doc.canonical_text)) {
    if (p.start <= char_start && char_end <= p.end) {
      paraIndex = p.index;
      break;
    }
  }

  const hasPage = page !== null;
  const hasSection = section !== null;
  const flags: Locator["flags"] = !hasPage && !hasSection ? ["coarse_locator"] : [];
  const kind: Locator["kind"] = hasPage ? "paged" : hasSection ? "flat" : "coarse";
  return {
    page,
    section,
    para_index: paraIndex,
    char_start,
    char_end,
    kind,
    flags,
  };
}

export function setVerificationState(span: EvidenceSpan, verdict: Verdict): EvidenceSpan {
  return { ...span, verification_state: verdict };
}
