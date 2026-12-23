// Domain layer tests: enums are closed, schemas validate,
// invariants hold. A value outside a frozen set must never enter state.

import { describe, it, expect } from "vitest";
import {
  VERDICTS,
  CLAIM_TYPES,
  EXCLUDED_REASONS,
  RELATIONSHIP_TYPES,
  REASONING_BASES,
  MISMATCH_TYPES,
  CHECK_IDS,
  CHECK_RESULTS,
  PROVENANCE_STATUSES,
  QUARANTINE_CODES,
  isVerdict,
  isRelationshipType,
  isReasoningBasis,
  isMismatchType,
} from "../core/domain/index.js";
import { claimId, evidenceId, relationshipId, explanationId, runId, documentId } from "../core/domain/index.js";
import { reduce, ribbonFrom } from "../core/verdict/index.js";
import type { Claim, EvidenceSpan, Relationship } from "../core/domain/index.js";

describe("frozen enums are closed sets", () => {
  it("verdicts: exactly the six frozen strings", () => {
    expect(VERDICTS).toEqual([
      "SUPPORTED",
      "PARTIALLY_SUPPORTED",
      "CONTRADICTED",
      "INSUFFICIENT",
      "UNSUPPORTED",
      "NOT_CHECKABLE",
    ]);
  });

  it("relationship types: exactly the four frozen strings", () => {
    expect(RELATIONSHIP_TYPES).toEqual(["supports", "partially_supports", "contradicts", "related_insufficient"]);
  });

  it("no fifth relationship type / seventh verdict exists", () => {
    expect(RELATIONSHIP_TYPES).toHaveLength(4);
    expect(VERDICTS).toHaveLength(6);
  });

  it("other closed sets have their frozen members", () => {
    expect(CLAIM_TYPES).toEqual(["factual", "numerical", "attribution", "comparison"]);
    expect(EXCLUDED_REASONS).toEqual(["prediction", "opinion", "definition", "interpretation", "pure_quotation", "normative"]);
    expect(REASONING_BASES).toContain("mechanical_number_check");
    expect(REASONING_BASES).toContain("mechanical_scope_check");
    expect(REASONING_BASES).toContain("ai_entailment");
    expect(MISMATCH_TYPES).toEqual(["numerical", "entity", "temporal", "scope", "negation", "conflict", "none"]);
    expect(CHECK_IDS).toEqual(["numeric_equality", "numeric_threshold", "entity_equality", "date_flag", "scope_check"]);
    expect(CHECK_RESULTS).toEqual(["match", "mismatch", "flag", "not_applicable"]);
    expect(PROVENANCE_STATUSES).toEqual(["verified", "quarantined"]);
    expect(QUARANTINE_CODES).toEqual(["quote_mismatch", "locator_unresolvable", "source_missing", "parse_drift"]);
  });

  it("runtime guards reject out-of-enum values (INV-22)", () => {
    expect(isVerdict("SUPPORTED")).toBe(true);
    expect(isVerdict("supported")).toBe(false);
    expect(isVerdict("MAYBE")).toBe(false);
    expect(isRelationshipType("contradicts")).toBe(true);
    expect(isRelationshipType("mostly_true")).toBe(false);
    expect(isReasoningBasis("ai_entailment")).toBe(true);
    expect(isReasoningBasis("vibes")).toBe(false);
    expect(isMismatchType("numerical")).toBe(true);
    expect(isMismatchType("kinda")).toBe(false);
  });
});

describe("deterministic IDs (§3.2)", () => {
  it("IDs are stable given identical inputs", () => {
    expect(claimId(1)).toBe("cl_0001");
    expect(evidenceId(42)).toBe("ev_0042");
    expect(relationshipId(7)).toBe("rel_0007");
    expect(explanationId(3)).toBe("exp_0003");
  });

  it("content-derived IDs hash deterministically", () => {
    expect(documentId("abc")).toBe(documentId("abc"));
    expect(documentId("abc")).not.toBe(documentId("abd"));
    expect(runId("h", "2026-01-01T00:00:00.000Z")).toBe(runId("h", "2026-01-01T00:00:00.000Z"));
    expect(runId("h", "2026-01-01T00:00:00.000Z")).not.toBe(runId("h", "2026-01-01T00:00:01.000Z"));
  });
});

// ---- Reducer test doubles ----
function mkClaim(overrides: Partial<Claim> = {}): Claim {
  return {
    claim_id: "cl_0001",
    document_id: "doc_x",
    locator: { page: null, section: null, para_index: 0, char_start: 0, char_end: 10, kind: "coarse", flags: [] },
    original_text: "claim text",
    normalized_text: "claim text",
    claim_type: "factual",
    excluded_reason: null,
    checkable: true,
    atomic_parts: ["claim text"],
    slots: { numbers: [], entities: [], dates: [], qualifiers: [] },
    source_sentence_hash: "sha256:x",
    extraction_meta: { proposal_source: "ai", re_anchored: true, feature_verified: true },
    ...overrides,
  };
}
function mkSpan(id: string): EvidenceSpan {
  return {
    evidence_id: id,
    claim_id: "cl_0001",
    source_id: "src_A",
    source_title: "A",
    locator: { page: null, section: null, para_index: 0, char_start: 0, char_end: 10, kind: "coarse", flags: [] },
    quote: "span",
    quote_hash: "sha256:y",
    provenance_status: "verified",
    provenance_error: null,
    retrieval: { method: "bm25", score: 1, rank: 1 },
    capture_meta: { captured_at: "t", capture_method: "exhaustive_scan" },
    verification_state: null,
  };
}
function mkRel(overrides: Partial<Relationship>): Relationship {
  return {
    relationship_id: "rel_0001",
    claim_id: "cl_0001",
    evidence_id: "ev_0001",
    relationship_type: "related_insufficient",
    reasoning_basis: "ai_entailment",
    mechanical_checks: [],
    atomic_support: null,
    insufficiency_reason: "near miss",
    mismatch_type: "none",
    explanation_ref: null,
    ...overrides,
  };
}

describe("verdict reducer — frozen derivation table (§10.2, §2.3)", () => {
  const claim = mkClaim();
  const span = mkSpan("ev_0001");

  it("contradiction dominates supporting evidence", () => {
    const rels = [
      mkRel({ relationship_id: "rel_1", relationship_type: "supports", reasoning_basis: "ai_entailment" }),
      mkRel({
        relationship_id: "rel_2",
        relationship_type: "contradicts",
        reasoning_basis: "mechanical_number_check",
        mismatch_type: "numerical",
        mechanical_checks: [{ check: "numeric_equality", claim_slot: { kind: "number", value: 42, unit: "%" }, evidence_slot: { kind: "number", value: 24, unit: "%" }, result: "mismatch", detail: "42% vs 24%", decisive: true }],
      }),
    ];
    const r = reduce(claim, rels, [span]);
    expect(r.verdict).toBe("CONTRADICTED");
    expect(r.conflict_flag).toBe(true); // support + contradiction coexist → flagged
  });

  it("contradiction alone → CONTRADICTED, no conflict flag", () => {
    const rels = [
      mkRel({ relationship_id: "rel_2", relationship_type: "contradicts", reasoning_basis: "ai_entailment", mismatch_type: "negation" }),
    ];
    const r = reduce(claim, rels, [span]);
    expect(r.verdict).toBe("CONTRADICTED");
    expect(r.conflict_flag).toBe(false);
  });

  it("full support → SUPPORTED", () => {
    const r = reduce(claim, [mkRel({ relationship_type: "supports", reasoning_basis: "ai_entailment", atomic_support: { parts: [0] } })], [span]);
    expect(r.verdict).toBe("SUPPORTED");
  });

  it("partial support → PARTIALLY_SUPPORTED with non-empty remainder", () => {
    const twoPart = mkClaim({ atomic_parts: ["a", "b"] });
    const r = reduce(twoPart, [mkRel({ relationship_type: "partially_supports", reasoning_basis: "ai_partial_entailment", atomic_support: { parts: [0] } })], [span]);
    expect(r.verdict).toBe("PARTIALLY_SUPPORTED");
    expect(r.remainder).toEqual(["b"]);
  });

  it("insufficient → INSUFFICIENT (reason required)", () => {
    const r = reduce(claim, [mkRel({ relationship_type: "related_insufficient" })], [span]);
    expect(r.verdict).toBe("INSUFFICIENT");
  });

  it("no relationships → UNSUPPORTED (the labeled empty case)", () => {
    const r = reduce(claim, [], []);
    expect(r.verdict).toBe("UNSUPPORTED");
  });

  it("NOT_CHECKABLE claims never enter the reducer", () => {
    const nc = mkClaim({ checkable: false, excluded_reason: "prediction" });
    expect(() => reduce(nc, [], [])).toThrow();
  });

  it("rejects relationships referencing unknown/non-verified spans", () => {
    expect(() => reduce(claim, [mkRel({ evidence_id: "ev_missing" })], [span])).toThrow();
    const q = mkSpan("ev_0001");
    (q as { provenance_status: string }).provenance_status = "quarantined";
    expect(() => reduce(claim, [mkRel({})], [q])).toThrow();
  });

  it("rejects partial support with empty or full coverage (§10.3)", () => {
    // full coverage must have been supports
    const twoPart = mkClaim({ atomic_parts: ["a", "b"] });
    expect(() =>
      reduce(twoPart, [mkRel({ relationship_type: "partially_supports", reasoning_basis: "ai_partial_entailment", atomic_support: { parts: [0, 1] } })], [span]),
    ).toThrow();
    // empty coverage is not partial support
    expect(() =>
      reduce(twoPart, [mkRel({ relationship_type: "partially_supports", reasoning_basis: "ai_partial_entailment", atomic_support: { parts: [] } })], [span]),
    ).toThrow();
  });

  it("is deterministic: same input, same output (twice)", () => {
    const rels = [
      mkRel({ relationship_type: "related_insufficient" }),
      mkRel({ relationship_id: "rel_2", evidence_id: "ev_0001", relationship_type: "contradicts", reasoning_basis: "ai_entailment", mismatch_type: "negation" }),
    ];
    const a = reduce(claim, rels, [span]);
    const b = reduce(claim, rels, [span]);
    expect(a).toEqual(b);
  });

  it("INSUFFICIENT never auto-upgrades (no upgrade path in the table)", () => {
    // relationships: 1 insufficient + 1 support-type with an unmet multi-part constraint is rejected;
    // plain insufficiency + nothing else stays INSUFFICIENT regardless of count.
    const r1 = reduce(claim, [mkRel({ relationship_type: "related_insufficient" })], [span]);
    const r5 = reduce(claim, [mkRel({}), mkRel({ relationship_id: "rel_2" }), mkRel({ relationship_id: "rel_3" })], [span]);
    expect(r1.verdict).toBe("INSUFFICIENT");
    expect(r5.verdict).toBe("INSUFFICIENT");
  });

  it("ribbon derives from results + claims (§26)", () => {
    const claims = [mkClaim(), mkClaim({ claim_id: "cl_0002" }), mkClaim({ claim_id: "cl_0003", checkable: false, excluded_reason: "opinion" })];
    const results = [
      { claim_id: "cl_0001", verdict: "CONTRADICTED" as const, conflict_flag: false, remainder: null, check_records: [], relationship_ids: [] },
      { claim_id: "cl_0002", verdict: "SUPPORTED" as const, conflict_flag: false, remainder: null, check_records: [], relationship_ids: [] },
    ];
    const ribbon = ribbonFrom(results, claims);
    expect(ribbon).toEqual({ total: 3, supported: 1, partially_supported: 0, contradicted: 1, insufficient: 0, unsupported: 0, not_checkable: 1 });
  });
});
