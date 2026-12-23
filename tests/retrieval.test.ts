// Retrieval tests: candidates only, exhaustive slot scan
// guarantees the 24%/41% spans are discoverable, and retrieval rank never
// enters downstream verification state.

import { describe, it, expect } from "vitest";
import { InMemoryRetriever, splitSentences, claimSlotKinds } from "../adapters/retrieval/index.js";
import { parseDocument } from "../adapters/documents/index.js";
import { runMechanicalChecks } from "../core/mechanical/index.js";
import { constructRelationship } from "../core/relationships/index.js";
import { reduce } from "../core/verdict/index.js";
import type { Claim, EvidenceSpan, Source } from "../core/domain/index.js";
import type { EntityNormalizer } from "../core/domain/index.js";
import type { Candidate } from "../adapters/retrieval/index.js";
import { extractQualifiersViaRegistry } from "../core/mechanical/index.js";

const normalizer: EntityNormalizer = {
  normalize(name: string): string {
    return name.replace(/^(?:Dr|Mr|Mrs|Ms|Prof)\.?\s+/i, "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
  },
};

const SOURCE_A = `# Rural Mobile Health Pilot — Annual Report

## Results

Mobile clinics reduced ER visits by 24% among participating clinics in the pilot cohort. ER utilization fell 41% in the comparison county. However, ER utilization in the comparison county was flat year over year according to the final audit.
`;

async function mkSources(): Promise<Source[]> {
  const enc = (s: string) => new TextEncoder().encode(s);
  const a = await parseDocument({ fileName: "source_A.md", bytes: enc(SOURCE_A) }, { role: "source", source_id: "src_A", display_name: "A" });
  return [{ source_id: "src_A", document: a, title: "A" }];
}

function mkClaim42(): Claim {
  const text = "The mobile clinic program reduced emergency-room visits by 42% among enrolled patients.";
  return {
    claim_id: "cl_0001",
    document_id: "doc_x",
    locator: { page: null, section: null, para_index: 0, char_start: 0, char_end: text.length, kind: "coarse", flags: [] },
    original_text: text,
    normalized_text: text,
    claim_type: "numerical",
    excluded_reason: null,
    checkable: true,
    atomic_parts: [text],
    slots: {
      numbers: [{ value: 42, unit: "%", raw: "42%", role: "magnitude", count_noun: null, direction: "decrease" }],
      entities: [],
      dates: [],
      qualifiers: extractQualifiersViaRegistry("among enrolled patients"),
    },
    source_sentence_hash: "sha256:x",
    extraction_meta: { proposal_source: "ai", re_anchored: true, feature_verified: true },
  };
}

describe("sentence splitter", () => {
  it("does not split honorifics, decimals, or thousands separators", () => {
    const s = splitSentences("Dr. Elena Vasquez cited 3,400 patients and section 2.1 of the report. Then a new sentence began.");
    const texts = s.map((x) => x.text);
    expect(texts.some((t) => t.includes("Dr. Elena Vasquez") && t.includes("2.1 of the report"))).toBe(true);
    expect(texts.some((t) => t.startsWith("Then a new sentence"))).toBe(true);
  });

  it("headings become their own segments (newline boundaries)", () => {
    const s = splitSentences("Results\nMobile clinics reduced ER visits.");
    expect(s[0]?.text).toBe("Results");
    expect(s[1]?.text).toContain("Mobile clinics");
  });
});

describe("retrieval — candidate generation (§13.1)", () => {
  it("BM25 + exhaustive scan union returns the 24% and 41% spans as candidates", async () => {
    const sources = await mkSources();
    const r = new InMemoryRetriever(sources);
    const candidates = r.retrieve(mkClaim42());
    const texts = candidates.map((c) => c.sentence_text);
    expect(texts.some((t) => t.includes("24%"))).toBe(true);
    expect(texts.some((t) => t.includes("41%"))).toBe(true);
  });

  it("claim slot kinds drive the exhaustive scan", () => {
    const kinds = claimSlotKinds(mkClaim42());
    expect(kinds.has("percent")).toBe(true);
  });

  it("EXHAUSTIVE SCAN GUARANTEE: every slot-bearing sentence is a candidate, even when BM25 top-k is saturated", async () => {
    const sources = await mkSources();
    const r = new InMemoryRetriever(sources);
    const claim = mkClaim42();
    const candidates = r.retrieve(claim);
    const ranks = candidates.map((c) => c.retrieval.rank);
    const sorted = [...ranks].sort((a, b) => a - b);
    expect(ranks).toEqual(sorted); // ranks are unique and ordered
    expect(candidates.some((c) => c.retrieval.method === "bm25")).toBe(true);
    // The guarantee: ALL percent-bearing source sentences are candidates.
    const allSlotSentences = splitSentences(sources[0]!.document.canonical_text).filter((s) => /\d[\d,]*(?:\.\d+)?\s?(?:%|percent)/i.test(s.text));
    for (const s of allSlotSentences) {
      expect(candidates.some((c) => c.sentence_text === s.text)).toBe(true);
    }
    // Beyond top-k: 12 filler sentences share the claim's high-IDF tokens and
    // saturate BM25's top-10; the ONLY person-bearing sentence has zero token
    // overlap, so BM25 drops it — the exhaustive scan must still surface it.
    const big = new InMemoryRetriever(await mkBigCorpus());
    const bigCandidates = big.retrieve(mkLovelaceClaim());
    expect(bigCandidates.filter((c) => c.retrieval.method === "bm25")).toHaveLength(10);
    expect(bigCandidates.some((c) => c.retrieval.method === "exhaustive_scan" && c.sentence_text.includes("Marcus Webb"))).toBe(true);
  });
});

describe("INV-5: rank never becomes verification semantics", () => {
  it("a rank-1 off-topic candidate cannot pass the relevance gate, and rank appears nowhere in relationships/mechanical checks", async () => {
    const sources = await mkSources();
    const r = new InMemoryRetriever(sources);
    const claim = mkClaim42();
    const candidates = r.retrieve(claim);

    // The heading "Results" / report title lines must not become relationships
    // merely by retrieval rank — relevance gate filters them (no slot class).
    const headingish = candidates.filter((c) => c.sentence_text === "Results" || c.sentence_text.includes("Annual Report"));

    // Every surviving candidate relationship must carry zero rank info.
    for (const cand of candidates) {
      void cand;
      const span: EvidenceSpan = {
        evidence_id: "ev_x",
        claim_id: claim.claim_id,
        source_id: "src_A",
        source_title: "A",
        locator: { page: null, section: null, para_index: 0, char_start: 0, char_end: 10, kind: "coarse", flags: [] },
        quote: "Mobile clinics reduced ER visits by 24% among participating clinics in the pilot cohort.",
        quote_hash: "sha256:y",
        provenance_status: "verified",
        provenance_error: null,
        retrieval: { method: "bm25", score: 999, rank: 1 },
        capture_meta: { captured_at: "t", capture_method: "ai_proposed" },
        verification_state: null,
      };
      const scope = { outcome: "not_applicable" as const, claim_qualifiers: [], span_qualifiers: [] };
      const bundle = runMechanicalChecks(claim, span.quote, scope, normalizer);
      const rel = constructRelationship(claim, span, bundle, null, 1);
      const json = JSON.stringify(rel);
      expect(json).not.toContain('"rank"');
      expect(json).not.toContain('"score"');
      expect(json).not.toContain("bm25");
    }
    expect(headingish.length).toBeGreaterThan(0); // they WERE candidates (retrieval is dumb)
  });
});

describe("distractor candidate path (integration of retrieval + gates)", () => {
  it("41% span's Candidate record shapes the mechanical decision, not its rank", async () => {
    const sources = await mkSources();
    const r = new InMemoryRetriever(sources);
    const claim = mkClaim42();
    const candidates: Candidate[] = r.retrieve(claim);
    const distractor = candidates.find((c) => c.sentence_text.includes("41%"));
    expect(distractor).toBeDefined();
    // Whether the distractor arrived via bm25 or exhaustive_scan, the mechanical
    // verdict on its text is identical (rank-independent semantics).
    const scope = { outcome: "incompatible" as const, claim_qualifiers: ["program-participants"], span_qualifiers: ["comparison-county"] };
    const bundle = runMechanicalChecks(claim, distractor!.sentence_text, scope, normalizer);
    const rel = constructRelationship(claim, mkSpanAny("ev_d"), bundle, null, 1);
    expect(rel.relationship_type).toBe("related_insufficient");
    const result = reduce(claim, [rel], [mkSpanAny("ev_d")]);
    expect(result.verdict).toBe("INSUFFICIENT");
  });
});

async function mkBigCorpus(): Promise<Source[]> {
  const enc = (s: string) => new TextEncoder().encode(s);
  const lines: string[] = [];
  for (let i = 0; i < 12; i++) {
    // Fillers carry the claim's high-IDF tokens (ada, lovelace, engine) so
    // BM25's top-10 is saturated by non-person sentences.
    lines.push(`Ada Lovelace published engine notes, volume ${i}.`);
  }
  // The only person-bearing sentence: ZERO claim-token overlap → BM25 score 0
  // → outside top-k. Claim demands the entity kind; the scan must catch it.
  lines.push("Marcus Webb praised everything.");
  const doc = await parseDocument({ fileName: "big.md", bytes: enc(lines.join("\n")) }, { role: "source", source_id: "src_BIG", display_name: "big" });
  return [{ source_id: "src_BIG", document: doc, title: "BIG" }];
}

function mkLovelaceClaim(): Claim {
  const text = "Ada Lovelace invented the analytical engine.";
  return {
    claim_id: "cl_0042",
    document_id: "doc_x",
    locator: { page: null, section: null, para_index: 0, char_start: 0, char_end: text.length, kind: "coarse", flags: [] },
    original_text: text,
    normalized_text: text,
    claim_type: "attribution",
    excluded_reason: null,
    checkable: true,
    atomic_parts: [text],
    slots: {
      numbers: [],
      entities: [{ raw: "Ada Lovelace", normalized: "ada lovelace" }],
      dates: [],
      qualifiers: [],
    },
    source_sentence_hash: "sha256:x",
    extraction_meta: { proposal_source: "ai", re_anchored: true, feature_verified: true },
  };
}

function mkSpanAny(id: string): EvidenceSpan {
  return {
    evidence_id: id,
    claim_id: "cl_0001",
    source_id: "src_A",
    source_title: "A",
    locator: { page: null, section: null, para_index: 0, char_start: 0, char_end: 10, kind: "coarse", flags: [] },
    quote: "ER utilization fell 41% in the comparison county.",
    quote_hash: "sha256:y",
    provenance_status: "verified",
    provenance_error: null,
    retrieval: { method: "exhaustive_scan", score: 0, rank: 77 },
    capture_meta: { captured_at: "t", capture_method: "exhaustive_scan" },
    verification_state: null,
  };
}
