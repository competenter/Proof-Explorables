// End-to-end test: the canonical 9-claim/5-source fixture must run
// through the REAL pipeline (parse → propose → re-anchor → decompose → retrieve →
// capture → gates → mechanical checks → relationships → reducer → explanations)
// and reproduce the frozen ribbon. Uses the shipped fixture caches (hand-audited
// temperature-0 classifier anchors); every mechanical decision is real code.

import { describe, it, expect } from "vitest";
import { runFixture, diffExpectations, loadExpectations } from "../cli/run-fixture.js";
import type { RunOutput } from "../application/index.js";
import type { EvidenceSpan, Relationship, VerificationResult } from "../core/domain/index.js";

// One shared real run for all assertions (determinism is asserted separately).
let out: RunOutput | null = null;
async function theRun(): Promise<RunOutput> {
  if (out === null) out = (await runFixture({ persist: false })).output;
  return out;
}

const byClaim = (o: RunOutput, id: string) => o.results.find((r) => r.claim_id === id);
const relsOf = (o: RunOutput, id: string) => o.relationships.filter((r) => r.claim_id === id);
const spansOf = (o: RunOutput, id: string) => o.spans.filter((s) => s.claim_id === id);

function relOf(o: RunOutput, claimId: string, sourceId: string, quoteContains: string): Relationship {
  const cands = relsOf(o, claimId).filter((r) => {
    const s = o.spans.find((sp) => sp.evidence_id === r.evidence_id);
    return s !== undefined && s.source_id === sourceId && s.quote.includes(quoteContains);
  });
  expect(cands.length, `${claimId}/${sourceId}/${quoteContains}: expected exactly 1 relationship`).toBe(1);
  const rel = cands[0];
  expect(rel).toBeDefined();
  return rel as Relationship;
}

describe("canonical fixture E2E (frozen S1 outcomes)", () => {
  it("reproduces the frozen ribbon: 9 · 1 · 1 · 4 · 1 · 1 · 1", async () => {
    const o = await theRun();
    expect(o.counts).toEqual({
      total: 9,
      supported: 1,
      partially_supported: 1,
      contradicted: 4,
      insufficient: 1,
      unsupported: 1,
      not_checkable: 1,
    });
  });

  it("yields the frozen verdict per claim", async () => {
    const o = await theRun();
    const expected: Record<string, string> = {
      cl_0001: "CONTRADICTED",
      cl_0002: "PARTIALLY_SUPPORTED",
      cl_0003: "INSUFFICIENT",
      cl_0004: "UNSUPPORTED",
      cl_0005: "CONTRADICTED",
      cl_0006: "CONTRADICTED",
      cl_0007: "NOT_CHECKABLE",
      cl_0008: "SUPPORTED",
      cl_0009: "CONTRADICTED",
    };
    for (const [id, verdict] of Object.entries(expected)) {
      const r = byClaim(o, id);
      if (verdict === "NOT_CHECKABLE") {
        const claim = o.claims.find((c) => c.claim_id === id);
        expect(claim?.checkable, `${id} must be excluded pre-retrieval`).toBe(false);
        expect(claim?.excluded_reason).toBe("prediction");
      } else {
        expect(r?.verdict, id).toBe(verdict);
      }
    }
  });

  it("exactly 9 claims are proposed and cl_0007 never enters the reducer", async () => {
    const o = await theRun();
    expect(o.claims).toHaveLength(9);
    const cl7 = o.claims.find((c) => c.claim_id === "cl_0007");
    expect(cl7?.checkable).toBe(false);
    // NOT_CHECKABLE: no spans, no relationships, no result.
    expect(o.results.find((r) => r.claim_id === "cl_0007")).toBeUndefined();
    expect(spansOf(o, "cl_0007")).toHaveLength(0);
    expect(relsOf(o, "cl_0007")).toHaveLength(0);
  });
});

describe("Magic Moment: 42% → 24% mechanical contradiction", () => {
  it("cl_0001 contradicts src_A via mechanical_number_check (42% vs 24%)", async () => {
    const o = await theRun();
    const rel = relOf(o, "cl_0001", "src_A", "Mobile clinics reduced ER visits by 24%");
    expect(rel.relationship_type).toBe("contradicts");
    expect(rel.reasoning_basis).toBe("mechanical_number_check");
    expect(rel.mismatch_type).toBe("numerical");
    // The decisive record must print BOTH grounded values (no hard-coded prose).
    const decisive = rel.mechanical_checks.filter((c) => c.decisive);
    expect(decisive.length).toBeGreaterThan(0);
    const numeric = decisive.find((c) => c.check === "numeric_equality");
    expect(numeric).toBeDefined();
    expect(numeric?.result).toBe("mismatch");
    expect(numeric?.claim_slot).toMatchObject({ kind: "number", value: 42, unit: "%" });
    expect(numeric?.evidence_slot).toMatchObject({ kind: "number", value: 24, unit: "%" });
    // Explanation grounds the numbers in the check record, not a template literal.
    const exp = o.explanations.find((e) => e.claim_id === "cl_0001");
    expect(exp?.body).toContain("42");
    expect(exp?.body).toContain("24");
  });

  it("reducer derives CONTRADICTED from the relationship set, never an override", async () => {
    const o = await theRun();
    const r = byClaim(o, "cl_0001") as VerificationResult;
    const rels = relsOf(o, "cl_0001");
    expect(rels.some((x) => x.relationship_type === "contradicts")).toBe(true);
    expect(r.verdict).toBe("CONTRADICTED");
    // No upgrade paths: contradiction dominates even when support exists (cl_0009).
    const r9 = byClaim(o, "cl_0009") as VerificationResult;
    const rels9 = relsOf(o, "cl_0009");
    expect(rels9.some((x) => x.relationship_type === "supports")).toBe(true);
    expect(rels9.some((x) => x.relationship_type === "contradicts")).toBe(true);
    expect(r9.verdict).toBe("CONTRADICTED");
    expect(r9.conflict_flag).toBe(true); // support coexists → flagged
    // cl_0001 has no support-type relationship → flag false.
    expect(r.conflict_flag).toBe(false);
  });
});

describe("adversarial invariants (S1 §12–§14)", () => {
  it("the 41% distractor NEVER supports cl_0001 — scope gate holds", async () => {
    const o = await theRun();
    // The span must be surfaced (transparency)…
    const span = spansOf(o, "cl_0001").find((s) => s.source_id === "src_A" && s.quote.includes("41%"));
    expect(span).toBeDefined();
    // …but only as related_insufficient (mechanical scope check), never support-type.
    const rel = relOf(o, "cl_0001", "src_A", "ER utilization fell 41%");
    expect(rel.relationship_type).toBe("related_insufficient");
    expect(rel.reasoning_basis).toBe("mechanical_scope_check");
    expect(rel.insufficiency_reason).toBeTruthy();
    // Numeric record demoted to non-decisive under scope incompatibility (precedence).
    const numeric = rel.mechanical_checks.filter((c) => c.check === "numeric_equality");
    expect(numeric.every((c) => !c.decisive)).toBe(true);
    // Same sentence DOES support cl_0009 — the gate is per-claim, not per-sentence.
    const rel9 = relOf(o, "cl_0009", "src_A", "ER utilization fell 41%");
    expect(rel9.relationship_type).toBe("supports");
  });

  it("partially-supporting span (cl_0002) covers a strict subset of atomic parts", async () => {
    const o = await theRun();
    const rel = relOf(o, "cl_0002", "src_B", "On page two of the survey instrument, 87");
    expect(rel.relationship_type).toBe("partially_supports");
    expect(rel.reasoning_basis).toBe("ai_partial_entailment");
    expect(rel.atomic_support?.parts).toEqual([0]);
    const claim = o.claims.find((c) => c.claim_id === "cl_0002");
    expect(claim?.atomic_parts).toHaveLength(2);
    const r = byClaim(o, "cl_0002") as VerificationResult;
    expect(r.verdict).toBe("PARTIALLY_SUPPORTED");
    expect(r.remainder).toEqual([claim?.atomic_parts?.[1]]);
  });

  it("entity mismatch contradicts via mechanical check (Elena Vasquez vs Marcus Webb)", async () => {
    const o = await theRun();
    const rel = relOf(o, "cl_0006", "src_E", "Dr. Marcus Webb");
    expect(rel.relationship_type).toBe("contradicts");
    expect(rel.reasoning_basis).toBe("mechanical_entity_check");
    expect(rel.mismatch_type).toBe("entity");
    const decisive = rel.mechanical_checks.filter((c) => c.decisive);
    expect(decisive.some((c) => c.check === "entity_equality" && c.result === "mismatch")).toBe(true);
  });

  it("temporal flag alone (2018 note, cl_0005) never produces a verdict", async () => {
    const o = await theRun();
    // cl_0005's only non-support relationships must not be date-flag-only contradictions.
    const rel = relOf(o, "cl_0005", "src_A", "An earlier draft of this section circulated in 2018");
    expect(rel.relationship_type).toBe("related_insufficient");
    expect(rel.relationship_type !== "contradicts").toBe(true);
  });

  it("threshold check compares span % against the claim's threshold (cl_0008 SUPPORTED)", async () => {
    const o = await theRun();
    const rel = relOf(o, "cl_0008", "src_B", "On page two of the survey instrument, 87");
    expect(rel.relationship_type).toBe("supports");
    const r = byClaim(o, "cl_0008") as VerificationResult;
    expect(r.verdict).toBe("SUPPORTED");
    const threshold = rel.mechanical_checks.find((c) => c.check === "numeric_threshold");
    expect(threshold).toBeDefined();
    expect(threshold?.claim_slot).toMatchObject({ kind: "number", value: 80, unit: "%" });
  });
});

describe("provenance & audit invariants on the real run", () => {
  it("every relationship references a VERIFIED span", async () => {
    const o = await theRun();
    expect(o.spans.length).toBeGreaterThan(0);
    for (const rel of o.relationships) {
      const span = o.spans.find((s) => s.evidence_id === rel.evidence_id);
      expect(span, rel.relationship_id).toBeDefined();
      expect(span?.provenance_status, `${rel.relationship_id} span`).toBe("verified");
      expect(span?.provenance_error).toBeNull();
    }
  });

  it("every span quote is EXACT canonical_text.slice(char_start, char_end) of its source", async () => {
    const o = await theRun();
    const textOf = new Map(o.sources.map((s) => [s.source_id, s.document.canonical_text]));
    for (const s of o.spans as EvidenceSpan[]) {
      const text = textOf.get(s.source_id);
      expect(text, s.evidence_id).toBeDefined();
      expect(s.quote).toBe(text!.slice(s.locator.char_start, s.locator.char_end));
      expect(s.quote.length).toBeGreaterThan(0);
    }
  });

  it("quotes are verbatim source text — no generated prose in spans", async () => {
    const o = await theRun();
    // Every captured span's quote must exist verbatim in its source document.
    for (const s of o.spans) {
      const src = o.sources.find((x) => x.source_id === s.source_id);
      expect(src?.document.canonical_text.includes(s.quote), s.evidence_id).toBe(true);
    }
  });

  it("claim text is verbatim from the audited document", async () => {
    const o = await theRun();
    for (const c of o.claims) {
      expect(o.document.canonical_text.includes(c.original_text), c.claim_id).toBe(true);
    }
  });

  it("IDs are deterministic, unique, and gap-tolerant (quarantine attempts consume numbers)", async () => {
    const o = await theRun();
    // Span IDs: run-scoped, unique, non-decreasing in capture order.
    const spanIds = o.spans.map((s) => s.evidence_id);
    expect(new Set(spanIds).size).toBe(spanIds.length);
    const spanNums = spanIds.map((id) => Number(id.slice(3)));
    for (let i = 1; i < spanNums.length; i++) {
      const prev = spanNums[i - 1]!;
      const curr = spanNums[i]!;
      expect(curr).toBeGreaterThan(prev);
    }
    // Relationship IDs: unique within each claim (claim-scoped counter).
    for (const cid of new Set(o.relationships.map((r) => r.claim_id))) {
      const ids = o.relationships.filter((r) => r.claim_id === cid).map((r) => r.relationship_id);
      expect(new Set(ids).size, cid).toBe(ids.length);
    }
    // Claim IDs: cl_0001… in document order.
    expect(o.claims.map((c) => c.claim_id)).toEqual(
      o.claims.map((_, i) => `cl_${String(i + 1).padStart(4, "0")}`),
    );
  });

  it("INSUFFICIENT/UNSUPPORTED labels come from the reducer, not prose", async () => {
    const o = await theRun();
    // cl_0003: relationships exist but none decisive → INSUFFICIENT.
    const r3 = byClaim(o, "cl_0003") as VerificationResult;
    expect(relsOf(o, "cl_0003").every((x) => x.relationship_type === "related_insufficient")).toBe(true);
    expect(r3.verdict).toBe("INSUFFICIENT");
    // cl_0004: zero surfaced spans → UNSUPPORTED (the labeled empty set).
    expect(spansOf(o, "cl_0004")).toHaveLength(0);
    expect(relsOf(o, "cl_0004")).toHaveLength(0);
    const r4 = byClaim(o, "cl_0004") as VerificationResult;
    expect(r4.verdict).toBe("UNSUPPORTED");
    expect(r4.relationship_ids).toEqual([]);
  });
});

describe("determinism (three consecutive runs — §26.9 / F-16)", () => {
  it("produce identical claims/spans/relationships/results/counts", async () => {
    const a = await theRun();
    const b = (await runFixture({ persist: false })).output;
    const c = (await runFixture({ persist: false })).output;
    // Only capture timestamps may differ: strip the volatile field, compare the rest.
    const strip = (x: RunOutput) => ({
      claims: x.claims,
      spans: x.spans.map(({ capture_meta, ...rest }) => rest),
      relationships: x.relationships,
      results: x.results,
      counts: x.counts,
    });
    expect(strip(b)).toEqual(strip(a));
    expect(strip(c)).toEqual(strip(a));
    // Timestamps exist and are ISO strings in every run.
    for (const s of [...a.spans, ...b.spans, ...c.spans]) {
      expect(s.capture_meta.captured_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    }
  });

  it("the shipped expectations file still matches (regression harness)", async () => {
    const { output, expectations } = await runFixture({ persist: false });
    const exp = expectations ?? loadExpectations();
    expect(exp).not.toBeNull();
    const problems = diffExpectations(output, exp!);
    expect(problems).toEqual([]);
  });
});
