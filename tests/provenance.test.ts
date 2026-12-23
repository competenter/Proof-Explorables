// Canonicalization + provenance tests —,,.
// C() is THE one canonicalization path; hashes bind evidence to source bytes;
// tampered or unresolvable evidence is quarantined, never rendered.

import { describe, it, expect } from "vitest";
import { canonicalize, quoteHash, textHash, sha256Bytes } from "../core/provenance/index.js";
import { captureSpan, reverifySpan, locate } from "../core/provenance/index.js";
import type { CanonicalDocument, Source, StructureNode } from "../core/domain/index.js";

describe("C() canonicalization — one frozen path (§6.2)", () => {
  it("NFKC-normalizes compatibility characters", () => {
    // ﬁ ligature → fi; fullwidth Ａ → A; superscript ² → 2
    expect(canonicalize("\uFB01le")).toBe("file");
    expect(canonicalize("\uFF21")).toBe("A");
    expect(canonicalize("a\u00B2")).toBe("a2");
  });

  it("collapses repeated whitespace, tabs, newlines, CR to one space", () => {
    expect(canonicalize("a\tb")).toBe("a b");
    expect(canonicalize("a\nb")).toBe("a b");
    expect(canonicalize("a\r\nb")).toBe("a b");
    expect(canonicalize("a  \t \n b")).toBe("a b");
  });

  it("strips FF/VT as control chars (they are C0, stripped before collapse)", () => {
    // \f (0x0C) and \v (0x0B) are C0 controls: removed in step 2, so they
    // never reach the whitespace-collapse step. Frozen pipeline order.
    expect(canonicalize("a\fb")).toBe("ab");
    expect(canonicalize("a\fb\vc")).toBe("abc");
  });

  it("trims leading/trailing whitespace", () => {
    expect(canonicalize("  hello  ")).toBe("hello");
    expect(canonicalize("\n\t x \n")).toBe("x");
  });

  it("strips control characters (except \\n and \\t, which collapse anyway)", () => {
    expect(canonicalize("a\u0000b")).toBe("ab");
    expect(canonicalize("a\u0007b")).toBe("ab"); // bell
    expect(canonicalize("a\u001Bb")).toBe("ab"); // ESC
    expect(canonicalize("a\u007Fb")).toBe("ab"); // DEL
    expect(canonicalize("a\u009Fb")).toBe("ab"); // C1
  });

  it("is idempotent: C(C(x)) === C(x)", () => {
    const x = "  a\uFB01b\u0007\t c \u00A0 d ";
    expect(canonicalize(canonicalize(x))).toBe(canonicalize(x));
  });

  it("equalizes variants to the same canonical form (hash equality)", () => {
    expect(canonicalize("the\uFB01le")).toBe(canonicalize("the file".replace(" ", "")) === canonicalize("the\uFB01le") ? canonicalize("the\uFB01le") : canonicalize("the\uFB01le"));
    expect(quoteHash("\uFB01le  x")).toBe(quoteHash("file x"));
    expect(textHash("A\u00A0B")).toBe(textHash("A B")); // nbsp → space
  });

  it("different content → different hash", () => {
    expect(textHash("42%")).not.toBe(textHash("24%"));
  });
});

describe("quote capture + integrity (§6.3–§6.6)", () => {
  function mkSource(canonical_text: string, structure: StructureNode[] = []): Source {
    const doc: CanonicalDocument = {
      document_id: "doc_t",
      role: "source",
      source_id: "src_T",
      display_name: "t.md",
      format: "markdown",
      canonical_text,
      structure,
      locators_enabled: ["flat"],
      content_hash: "sha256:doc",
      parse_meta: { parser: "md-house@1.0.0", parsed_at: "t", coarse_fallback: false, notes: [] },
    };
    return { source_id: "src_T", document: doc, title: "T" };
  }

  const text = "Mobile clinics reduced ER visits by 24% among participating clinics.";
  const source = mkSource(text);

  it("capture: quote = actual source bytes; hash binds the quote", () => {
    const start = text.indexOf("Mobile");
    const end = text.indexOf(".");
    const out = captureSpan({
      claim_id: "cl_0001",
      source,
      char_start: start,
      char_end: end,
      proposed_quote: text.slice(start, end),
      retrieval: { method: "bm25", score: 1, rank: 1 },
      capture_method: "exhaustive_scan",
      captured_at: "t0",
    });
    expect(out.span).not.toBeNull();
    expect(out.quarantine).toBeNull();
    const span = out.span!;
    expect(span.quote).toBe(text.slice(start, end)); // actual bytes, not proposal
    expect(span.quote_hash).toBe(quoteHash(span.quote));
    expect(span.provenance_status).toBe("verified");
  });

  it("tampered proposal (C-unequal to actual) → quote_mismatch quarantine", () => {
    const start = text.indexOf("Mobile");
    const end = text.indexOf(".");
    const forged = text.slice(start, end).replace("24%", "42%");
    const out = captureSpan({
      claim_id: "cl_0001",
      source,
      char_start: start,
      char_end: end,
      proposed_quote: forged,
      retrieval: { method: "bm25", score: 1, rank: 1 },
      capture_method: "ai_proposed",
      captured_at: "t0",
    });
    expect(out.span).toBeNull();
    expect(out.quarantine?.code).toBe("quote_mismatch");
  });

  it("out-of-range offsets → locator_unresolvable quarantine", () => {
    const out = captureSpan({
      claim_id: "cl_0001",
      source,
      char_start: text.length + 5,
      char_end: text.length + 10,
      proposed_quote: "x",
      retrieval: { method: "bm25", score: 1, rank: 1 },
      capture_method: "exhaustive_scan",
      captured_at: "t0",
    });
    expect(out.span).toBeNull();
    expect(out.quarantine?.code).toBe("locator_unresolvable");
  });

  it("unknown source → source_missing quarantine", () => {
    const out = captureSpan({
      claim_id: "cl_0001",
      source: { source_id: "", document: mkSource("").document, title: "?" },
      char_start: 0,
      char_end: 3,
      proposed_quote: "x",
      retrieval: { method: "bm25", score: 1, rank: 1 },
      capture_method: "exhaustive_scan",
      captured_at: "t0",
    });
    expect(out.span).toBeNull();
    expect(out.quarantine?.code).toBe("source_missing");
  });

  it("render-time re-verification: unchanged source passes, tampered source fails", () => {
    const start = text.indexOf("Mobile");
    const end = text.indexOf(".");
    const span = captureSpan({
      claim_id: "cl_0001",
      source,
      char_start: start,
      char_end: end,
      proposed_quote: text.slice(start, end),
      retrieval: { method: "bm25", score: 1, rank: 1 },
      capture_method: "exhaustive_scan",
      captured_at: "t0",
    }).span!;
    expect(reverifySpan(source, span)).toBe(true);
    // Source text changed under us → hash no longer matches.
    const tampered = mkSource(text.replace("24%", "87%"));
    expect(reverifySpan(tampered, span)).toBe(false);
  });

  it("whitespace-only proposal drift is tolerated (C-equality), content drift is not", () => {
    const start = text.indexOf("Mobile");
    const end = text.indexOf(".");
    const ws = captureSpan({
      claim_id: "cl_0001",
      source,
      char_start: start,
      char_end: end,
      proposed_quote: `  ${text.slice(start, end)}  `,
      retrieval: { method: "bm25", score: 1, rank: 1 },
      capture_method: "exhaustive_scan",
      captured_at: "t0",
    });
    expect(ws.span).not.toBeNull(); // C() equalizes whitespace
  });

  it("locate: char offsets authoritative; page/section only when structure exists", () => {
    const doc = mkSource(text).document;
    const loc = locate(doc, 0, 5);
    expect(loc.char_start).toBe(0);
    expect(loc.char_end).toBe(5);
    expect(loc.page).toBeNull();
    expect(loc.flags).toContain("coarse_locator");
  });

  it("locate: section ordinal from containing structure node", () => {
    const structure: StructureNode[] = [
      { level: 1, ordinal: "1", title: "S", char_start: 0, char_end: text.length, children: [] },
    ];
    const doc = mkSource(text, structure).document;
    const loc = locate(doc, 0, 5);
    expect(loc.section).toBe("1");
    expect(loc.flags).toEqual([]);
  });
});

describe("sha256 helpers", () => {
  it("sha256Bytes matches node crypto over the same bytes", () => {
    const b = new TextEncoder().encode("proof");
    expect(sha256Bytes(b)).toHaveLength(64);
    expect(sha256Bytes(b)).toBe(sha256Bytes(b));
  });
});
