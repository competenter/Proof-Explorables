// Frontend regression tests — the pure presentation layer over real pipeline
// output. These pin that the redesigned UI derives every displayed value from
// the actual verification data (no hardcoded 42/24, no invented labels).

import { describe, expect, it } from "vitest";
import {
  ATTENTION_VERDICTS,
  UNSUPPORTED_FALLBACK,
  VERDICT_GROUP_ORDER,
  breadcrumb,
  checkSymbol,
  claimVerdict,
  coveredParts,
  defaultSelection,
  emptyEvidenceBody,
  evidenceViews,
  groupClaims,
  humanBasis,
  humanCheck,
  humanExcluded,
  humanMismatch,
  humanRelationship,
  humanType,
  insufficientReasons,
  isMechanical,
  keptSelection,
  keyComparison,
  quoteNeedles,
  segmentQuote,
  slotValue,
  VERDICT_LABEL,
  charRange,
  checkLines,
  claimMarks,
  claimParts,
  decisiveCheck,
  describeCheck,
  describeRunFailure,
  documentLines,
  humanReferent,
  isAttention,
  isVerbatim,
  locationLabel,
  nearMissReason,
  partitionEvidence,
  relationshipBasisLabel,
  reviewOrder,
  sourceNames,
  spanMarks,
  stepClaim,
} from "../ui/present.js";
import { runFixture } from "../cli/run-fixture.js";

describe("verdict vocabulary — labels are human-readable, enums untouched", () => {
  it("maps each frozen verdict to a readable label (1:1, no others)", () => {
    const verdicts = [
      "SUPPORTED", "PARTIALLY_SUPPORTED", "CONTRADICTED", "INSUFFICIENT", "UNSUPPORTED", "NOT_CHECKABLE",
    ] as const;
    expect(Object.keys(VERDICT_GROUP_ORDER)).toHaveLength(6);
    for (const v of verdicts) {
      const label = VERDICT_LABEL[v];
      expect(typeof label).toBe("string");
      expect(label.length).toBeGreaterThan(0);
      // Readable: starts with an uppercase word, contains spaces where multiword.
      expect(label[0] === label[0]!.toUpperCase() || label === label.toLowerCase()).toBe(true);
      // Underlying enum string is never itself displayed as a label.
      expect(label).not.toBe(v);
    }
  });

  it("worst-first grouping follows the frozen Stage 1 §15 order", () => {
    expect(ATTENTION_VERDICTS).toEqual(["CONTRADICTED", "UNSUPPORTED"]);
    expect(VERDICT_GROUP_ORDER).toEqual([
      "CONTRADICTED", "UNSUPPORTED", "INSUFFICIENT", "PARTIALLY_SUPPORTED", "SUPPORTED", "NOT_CHECKABLE",
    ]);
  });
});

describe("humanized vocabulary", () => {
  it("claim types, excluded reasons, relationships, bases, checks, symbols", () => {
    expect(humanType("numerical")).toBe("Numerical");
    expect(humanExcluded("prediction")).toBe("prediction");
    expect(humanRelationship("contradicts")).toBe("Contradicts");
    expect(humanRelationship("related_insufficient")).toContain("insufficient");
    expect(isMechanical("mechanical_number_check")).toBe(true);
    expect(isMechanical("ai_entailment")).toBe(false);
    expect(humanBasis("ai_entailment")).toBe("Hand-written judgement or fallback rule (no model)");
    expect(humanBasis("ai_partial_entailment")).toBe(humanBasis("ai_entailment"));
    expect(humanCheck("numeric_equality")).toBe("Number equality");
    expect(humanMismatch("numerical")).toBe("Numerical mismatch");
    expect(checkSymbol("mismatch")).toBe("✗");
    expect(checkSymbol("match")).toBe("✓");
    expect(checkSymbol("flag")).not.toBe("✗");
  });

  it("locator breadcrumb stays honest to the parse guarantee", () => {
    expect(breadcrumb({ page: 4, section: "2.1", para_index: 2, char_start: 0, char_end: 1, kind: "paged", flags: [] })).toBe("p.4 · §2.1 · ¶3");
    expect(breadcrumb({ page: null, section: null, para_index: 0, char_start: 0, char_end: 1, kind: "coarse", flags: ["coarse_locator"] })).toBe("¶1");
  });

  it("slotValue formats numbers as value+unit", () => {
    expect(slotValue({ kind: "number", value: 42, unit: "%" })).toBe("42%");
    expect(slotValue({ kind: "number", value: 3400, unit: "" })).toBe("3400");
  });
});

describe("quote highlighting — real needles only, overlaps resolve to source first", () => {
  it("only highlights needles that actually occur in the verbatim quote", () => {
    const segs = segmentQuote(
      'Mobile clinics reduced ER visits by 24% among participating clinics.',
      [
        { text: "42%", cls: "mk-claim" }, // absent → ignored entirely
        { text: "24%", cls: "mk-source" },
      ],
    );
    const flat = segs.map((s) => s.text).join("");
    expect(flat).toBe("Mobile clinics reduced ER visits by 24% among participating clinics.");
    expect(segs.filter((s) => s.cls === "mk-source").map((s) => s.text)).toEqual(["24%"]);
    expect(segs.some((s) => s.cls === "mk-claim")).toBe(false);
  });

  it("case-insensitive needle matching for normalized entities", () => {
    const segs = segmentQuote("Dr. Marcus Webb praised the results.", [{ text: "marcus webb", cls: "mk-source" }]);
    expect(segs.filter((s) => s.cls === "mk-source").map((s) => s.text)).toEqual(["Marcus Webb"]);
  });

  it("source emphasis wins overlap over claim emphasis", () => {
    const segs = segmentQuote("reduced ER by 24%", [
      { text: "ER by 24%", cls: "mk-claim" },
      { text: "24%", cls: "mk-source" },
    ]);
    const hit = segs.find((s) => s.cls !== null);
    expect(hit?.cls).toBe("mk-source");
    expect(hit?.text).toBe("24%");
  });
});

describe("empty-evidence statement — rendered once, never duplicated", () => {
  it("falls back to the honest product sentence when no explanation exists", () => {
    expect(emptyEvidenceBody(null)).toBe(UNSUPPORTED_FALLBACK);
    expect(emptyEvidenceBody({ body: "   " })).toBe(UNSUPPORTED_FALLBACK);
  });

  it("uses the frozen template explanation verbatim when present", () => {
    expect(emptyEvidenceBody({ body: "No relevant evidence found in the provided corpus. This claim is not verified." })).toMatch(/^No relevant evidence/);
  });

  it("the fixture's unsupported explanation duplicates the empty statement, so the UI must not also render Why", async () => {
    const { output } = await runFixture({ persist: false });
    const unsupported = output.results.filter((r) => r.verdict === "UNSUPPORTED");
    for (const r of unsupported) {
      const exp = output.explanations.find((e) => e.claim_id === r.claim_id);
      if (exp !== undefined && exp.body.trim().length > 0) {
        // Same body → the Why section is suppressed by matching emptyEvidenceBody.
        expect(emptyEvidenceBody(exp)).toBe(exp.body);
      }
    }
  });
});

describe("real-pipeline wiring (canonical fixture RunOutput)", () => {
  it("the CONTRADICTED 42% claim presents 42 ↔ 24 from check records — never literals", async () => {
    const { output } = await runFixture({ persist: false });
    const claim = output.claims.find((c) => c.claim_id === "cl_0001");
    const result = output.results.find((r) => r.claim_id === "cl_0001");
    expect(claim).toBeDefined();
    expect(result?.verdict).toBe("CONTRADICTED");
    const cmp = keyComparison(claim!, result);
    expect(cmp).not.toBeNull();
    expect(cmp!.kind).toBe("number");
    expect(cmp!.claimed).toBe(claim!.slots.numbers[0]!.raw); // derived from the claim's own slot
    expect(cmp!.claimed).toBe("42%");
    expect(cmp!.reported).toBe("24%");
    expect(cmp!.detail).toBe("42% vs 24%");
    expect(cmp!.decisive).toBe(true);
    expect(cmp!.checkLabel).toBe("Number equality");
    expect(cmp!.basisLabel).toBe("Mechanical number check");
  });

  it("claim 9 (adversarial negation/conflict shape) has no fabricated numeric comparison", async () => {
    const { output } = await runFixture({ persist: false });
    const claim9 = output.claims.find((c) => c.claim_id === "cl_0009");
    const result9 = output.results.find((r) => r.claim_id === "cl_0009");
    expect(result9?.verdict).toBe("CONTRADICTED");
    expect(keyComparison(claim9!, result9)).toBeNull();
  });

  it("non-CONTRADICTED claims never produce a comparison block", async () => {
    const { output } = await runFixture({ persist: false });
    const claim8 = output.claims.find((c) => c.claim_id === "cl_0008");
    const result8 = output.results.find((r) => r.claim_id === "cl_0008");
    expect(result8?.verdict).toBe("SUPPORTED");
    expect(keyComparison(claim8!, result8)).toBeNull();
  });

  it("evidence views and needles for the 41% distractor come from real records", async () => {
    const { output } = await runFixture({ persist: false });
    const claim = output.claims.find((c) => c.claim_id === "cl_0001")!;
    const rels = output.relationships.filter((r) => r.claim_id === "cl_0001");
    const views = evidenceViews(rels, output.spans);
    expect(views.length).toBeGreaterThan(0);
    const distractor = views.find((v) => v.span?.quote.includes("41%"));
    expect(distractor).toBeDefined();
    expect(distractor!.relationship.relationship_type).toBe("related_insufficient");
    const needles = quoteNeedles(claim, distractor!.relationship);
    const texts = needles.map((n) => `${n.text}:${n.cls}`);
    expect(texts).toContain("42%:mk-claim");
    expect(texts).toContain("41%:mk-source");
    const segs = segmentQuote(distractor!.span!.quote, needles);
    expect(segs.filter((s) => s.cls === "mk-source").map((s) => s.text)).toEqual(["41%"]);
  });

  it("partial-support split is computed from claim.atomic_parts minus remainder", async () => {
    const { output } = await runFixture({ persist: false });
    const claim2 = output.claims.find((c) => c.claim_id === "cl_0002")!;
    const result2 = output.results.find((r) => r.claim_id === "cl_0002")!;
    expect(result2.verdict).toBe("PARTIALLY_SUPPORTED");
    const covered = coveredParts(claim2, result2);
    for (const part of covered) {
      expect(claim2.atomic_parts).toContain(part);
      expect((result2.remainder ?? []).includes(part)).toBe(false);
    }
  });

  it("insufficient reasons are collected from real relationships only", async () => {
    const { output } = await runFixture({ persist: false });
    const rels3 = output.relationships.filter((r) => r.claim_id === "cl_0003");
    const reasons = insufficientReasons(rels3);
    expect(reasons).toContain("correlation, not causation");
  });

  it("default selection lands on the worst-first attention claim (42% contradiction)", async () => {
    const { output } = await runFixture({ persist: false });
    const sel = defaultSelection(output.claims, output.results);
    expect(sel).toBe("cl_0001");
    expect(keptSelection(output.claims, "cl_0001")).toBe("cl_0001");
    expect(keptSelection(output.claims, "cl_0042")).toBeNull();
  });

  it("claimVerdict falls back to UNSUPPORTED for a checkable claim missing a result", () => {
    const fake = {
      claim_id: "cl_x", document_id: "doc",      locator: { page: null, section: null, para_index: null, char_start: 0, char_end: 0, kind: "coarse" as const, flags: [] },
      original_text: "text", normalized_text: "text", claim_type: "factual" as const, excluded_reason: null, checkable: true,
      atomic_parts: [], slots: { numbers: [], entities: [], dates: [], qualifiers: [] }, source_sentence_hash: "",
      extraction_meta: { proposal_source: "ai" as const, re_anchored: true as const, feature_verified: true as const },
    };
    expect(claimVerdict(fake, [])).toBe("UNSUPPORTED");
  });

  it("every fixture claim maps into a worse-first group and groups cover all 9 claims", async () => {
    const { output } = await runFixture({ persist: false });
    const groups = groupClaims(output.claims, output.results);
    const total = groups.reduce((n, g) => n + g.claims.length, 0);
    expect(total).toBe(output.claims.length);
    expect(groups[0]!.verdict).toBe("CONTRADICTED");
    expect(groups[0]!.claims[0]!.claim_id).toBe("cl_0001");
  });
});

// ---- Document-first redesign: queue, locations, provenance, checks, document marks ----

const fixtureRun = async () => (await runFixture({ persist: false })).output;
const idsOf = (xs: { claim_id: string }[]) => xs.map((c) => c.claim_id);

describe("review queue", () => {
  it("orders worst verdict first, document order within a verdict, NOT_CHECKABLE last", async () => {
    const o = await fixtureRun();
    const queue = reviewOrder(o.claims, o.results);
    expect(idsOf(queue)).toEqual(["cl_0001", "cl_0005", "cl_0006", "cl_0009", "cl_0004", "cl_0003", "cl_0002", "cl_0008", "cl_0007"]);
  });

  it("steps forward and back with wrap-around; an unknown position starts at the head", async () => {
    const o = await fixtureRun();
    const q = reviewOrder(o.claims, o.results);
    expect(stepClaim(q, "cl_0001", 1)).toBe("cl_0005");
    expect(stepClaim(q, "cl_0001", -1)).toBe("cl_0007");
    expect(stepClaim(q, "cl_0007", 1)).toBe("cl_0001");
    expect(stepClaim(q, "cl_missing", 1)).toBe("cl_0001");
    expect(stepClaim([], null, 1)).toBeNull();
  });

  it("only contradicted and unsupported verdicts are attention-worthy", () => {
    expect(isAttention("CONTRADICTED")).toBe(true);
    expect(isAttention("UNSUPPORTED")).toBe(true);
    expect(isAttention("INSUFFICIENT")).toBe(false);
    expect(isAttention("SUPPORTED")).toBe(false);
  });
});

describe("locations are the document's own words", () => {
  it("every span resolves to a section title (parser offsets regression), never a computed ordinal", async () => {
    const o = await fixtureRun();
    for (const s of o.spans) {
      const doc = o.sources.find((x) => x.source_id === s.source_id)!.document;
      expect(s.locator.section, s.evidence_id).not.toBeNull();
      expect(locationLabel(s.locator, doc), s.evidence_id).not.toContain("§");
    }
    const span24 = o.spans.find((s) => s.quote.includes("24%"))!;
    const doc24 = o.sources.find((x) => x.source_id === span24.source_id)!.document;
    expect(locationLabel(span24.locator, doc24)).toBe("Emergency Care");
    expect(o.claims.every((c) => c.locator.section !== null)).toBe(true);
  });

  it("falls back to the honest breadcrumb without a document, and names the source's own title", async () => {
    const o = await fixtureRun();
    expect(locationLabel({ page: null, section: "1.2", para_index: 0, char_start: 1, char_end: 2, kind: "flat", flags: [] })).toBe("§1.2 · ¶1");
    expect(charRange({ page: null, section: null, para_index: null, char_start: 149, char_end: 237, kind: "flat", flags: [] })).toBe("chars 149–237");
    expect(sourceNames(o.sources[0], "x")).toEqual({ file: "source_A.md", title: "Rural Mobile Health Pilot — Annual Report" });
    expect(sourceNames(undefined, "gone.md")).toEqual({ file: "gone.md", title: null });
  });
});

describe("render-time provenance re-verification", () => {
  it("every served span is byte-identical to its source text", async () => {
    const o = await fixtureRun();
    for (const s of o.spans) expect(isVerbatim(s, o.sources.find((x) => x.source_id === s.source_id)), s.evidence_id).toBe(true);
  });

  it("a tampered quote, a missing source, or a quarantined span is never shown as evidence", async () => {
    const o = await fixtureRun();
    const span = o.spans[0]!;
    const source = o.sources.find((x) => x.source_id === span.source_id);
    expect(isVerbatim({ ...span, quote: `${span.quote} (edited)` }, source)).toBe(false);
    expect(isVerbatim(span, undefined)).toBe(false);
    expect(isVerbatim({ ...span, provenance_status: "quarantined" }, source)).toBe(false);

    const rels = o.relationships.filter((r) => r.evidence_id === span.evidence_id);
    const views = evidenceViews(rels, [{ ...span, quote: "Not in the source." }], o.sources);
    expect(views).toHaveLength(1);
    expect(views[0]!.verbatim).toBe(false);
    expect(spanMarks(views, span.source_id)).toEqual([]); // unverifiable passages are never highlighted as evidence
  });
});

describe("evidence grouping and near-miss wording", () => {
  it("separates what the verdict rests on from what was merely retrieved", async () => {
    const o = await fixtureRun();
    const group = (id: string) => partitionEvidence(evidenceViews(o.relationships.filter((r) => r.claim_id === id), o.spans, o.sources));
    const g1 = group("cl_0001");
    expect(g1.primary.map((v) => v.relationship.relationship_type)).toEqual(["contradicts"]);
    expect(g1.related).toHaveLength(3);
    // the 41% distractor is still shown — as a near miss, never as support
    expect(g1.related.some((v) => v.span.quote.includes("41%"))).toBe(true);
    expect(g1.primary.concat(g1.related).some((v) => v.span.quote.includes("41%") && v.relationship.relationship_type === "supports")).toBe(false);
    // conflict: the contradiction leads, the supporting passage is shown beside it
    expect(group("cl_0009").primary.map((v) => v.relationship.relationship_type)).toEqual(["contradicts", "supports"]);
    // insufficient: the near misses ARE the evidence
    const g3 = group("cl_0003");
    expect(g3.primary).toHaveLength(2);
    expect(g3.related).toHaveLength(0);
  });

  it("shows the generic fallback reason only where it explains the verdict; mechanical reasons always", async () => {
    const o = await fixtureRun();
    const rel = (claim: string, quote: string) =>
      o.relationships.find((r) => r.claim_id === claim && o.spans.find((s) => s.evidence_id === r.evidence_id)!.quote.includes(quote))!;
    expect(nearMissReason(rel("cl_0001", "Community Health Program included"), "CONTRADICTED")).toBeNull();
    expect(nearMissReason(rel("cl_0005", "earlier draft"), "CONTRADICTED")).toBeNull();
    expect(nearMissReason(rel("cl_0001", "ER utilization fell 41%"), "CONTRADICTED")).toContain("scope-incompatible");
    expect(nearMissReason(rel("cl_0003", "Transportation vouchers were one"), "INSUFFICIENT")).toBe("correlation, not causation");
    expect(nearMissReason(rel("cl_0001", "24%"), "CONTRADICTED")).toBeNull(); // not a near miss
  });

  it("labels how each relationship was decided, including negation", async () => {
    const o = await fixtureRun();
    const of = (claim: string, type: string) => o.relationships.find((r) => r.claim_id === claim && r.relationship_type === type)!;
    expect(relationshipBasisLabel(of("cl_0009", "contradicts"))).toBe("Mechanical negation check");
    expect(relationshipBasisLabel(of("cl_0006", "contradicts"))).toBe("Mechanical entity check");
    expect(relationshipBasisLabel(of("cl_0001", "contradicts"))).toBe("Mechanical number check");
    expect(relationshipBasisLabel(of("cl_0008", "supports"))).toBe("Hand-written judgement or fallback rule (no model)");
  });
});

describe("check records in words", () => {
  it("humanizes referent classes", () => {
    expect(humanReferent("rating:excellent")).toBe("excellent");
    expect(humanReferent("rating:good|rating:excellent")).toBe("good or excellent");
    expect(humanReferent("rating:{good,excellent}")).toBe("good or excellent");
    expect(humanReferent("comparison-county")).toBe("comparison county");
  });

  it("no check line leaks internal tokens, and the partial-support scope reads plainly", async () => {
    const o = await fixtureRun();
    const all = o.relationships.flatMap((r) => r.mechanical_checks.map(describeCheck));
    expect(all.length).toBeGreaterThan(30);
    for (const l of all) expect(l.summary).not.toMatch(/\[|\]|not_applicable|full_coverage|referent|rating:|===/);
    const rel2 = o.relationships.find((r) => r.claim_id === "cl_0002" && r.relationship_type === "partially_supports")!;
    const { fired, skipped } = checkLines(rel2);
    expect(fired.map((l) => l.summary)).toContain("Claim says “excellent”; the source says “good or excellent”");
    expect(fired.find((l) => l.label === "Number equality")!.summary).toBe("87% = 87%");
    expect(skipped).toHaveLength(0);
  });

  it("separates checks that fired from checks with nothing to compare, decisive first", async () => {
    const o = await fixtureRun();
    const rel1 = o.relationships.find((r) => r.claim_id === "cl_0001" && r.relationship_type === "contradicts")!;
    const { fired } = checkLines(rel1);
    expect(fired[0]).toMatchObject({ label: "Number equality", summary: "42% ≠ 24%", decisive: true });
    const rel5 = o.relationships.find((r) => r.claim_id === "cl_0005" && r.relationship_type === "contradicts")!;
    expect(checkLines(rel5).fired[0]!.summary).toBe("twelve counties ≠ nine counties");
    for (const r of o.relationships) expect(checkLines(r).skipped.every((l) => !l.applies)).toBe(true);
  });

  it("a negation contradiction surfaces its decisive record without inventing a number comparison", async () => {
    const o = await fixtureRun();
    const res9 = o.results.find((r) => r.claim_id === "cl_0009");
    expect(decisiveCheck(res9)).toMatchObject({ label: "Direction of change", summary: "span states the trend was flat where the claim asserts a change" });
    expect(decisiveCheck(undefined)).toBeNull();
  });

  it("entity comparisons use the spellings of the document and the source", async () => {
    const o = await fixtureRun();
    const cmp = (id: string) => keyComparison(o.claims.find((c) => c.claim_id === id)!, o.results.find((r) => r.claim_id === id));
    expect(cmp("cl_0005")).toMatchObject({ kind: "entity", claimed: "twelve counties", reported: "nine counties" });
    expect(cmp("cl_0006")).toMatchObject({ kind: "entity", claimed: "Dr. Elena Vasquez", reported: "Dr. Marcus Webb" });
  });
});

describe("claim parts and the document view", () => {
  it("claim parts always rejoin to the verbatim claim; only a partial claim has covered/uncovered parts", async () => {
    const o = await fixtureRun();
    for (const c of o.claims) {
      const parts = claimParts(c, o.results.find((r) => r.claim_id === c.claim_id));
      expect(parts.map((p) => p.text).join(""), c.claim_id).toBe(c.original_text);
      const states = new Set(parts.map((p) => p.state));
      if (c.claim_id === "cl_0002") expect([...states].sort()).toEqual([null, "covered", "uncovered"].sort());
      else expect(states.has("covered") || states.has("uncovered"), c.claim_id).toBe(false);
    }
  });

  it("document lines rejoin to canonical_text; every claim's marked segments rejoin to its verbatim sentence", async () => {
    const o = await fixtureRun();
    const lines = documentLines(o.document, claimMarks(o.claims, o.results));
    expect(lines.map((l) => l.segments.map((s) => s.text).join("")).join("\n")).toBe(o.document.canonical_text);
    for (const c of o.claims) {
      const marked = lines.flatMap((l) => l.segments).filter((s) => s.markIds.includes(c.claim_id));
      expect(marked.map((s) => s.text).join(""), c.claim_id).toBe(c.original_text);
    }
    expect(lines.filter((l) => l.heading !== null).map((l) => [l.heading, o.document.canonical_text.slice(l.start, l.end)])).toEqual([
      [1, "Community Health Program — Year One Results"],
      [2, "Program Outcomes"],
      [2, "Notes"],
    ]);
  });

  it("a source's marks are exactly the verified cited spans of the selected claim", async () => {
    const o = await fixtureRun();
    const views = evidenceViews(o.relationships.filter((r) => r.claim_id === "cl_0001"), o.spans, o.sources);
    const marks = spanMarks(views, "src_A");
    expect(marks.map((m) => m.kind).sort()).toEqual(["rel-contradicts", "rel-related_insufficient"]);
    const srcA = o.sources.find((s) => s.source_id === "src_A")!.document;
    const lines = documentLines(srcA, marks);
    const marked = lines.flatMap((l) => l.segments).filter((s) => s.markIds.length > 0).map((s) => s.text);
    expect(marked).toContain("Mobile clinics reduced ER visits by 24% among participating clinics in the pilot cohort.");
    expect(marked).toContain("ER utilization fell 41% in the comparison county.");
    expect(spanMarks(views, "src_B").map((m) => m.kind)).toEqual(["rel-related_insufficient"]); // the 87% near miss
    expect(spanMarks(views, "src_D")).toEqual([]); // nothing cited from a source with no span for this claim
  });
});

describe("run failure wording", () => {
  it("an unreachable service is not reported as a failed verification", () => {
    expect(describeRunFailure(null, null).kind).toBe("unreachable");
    expect(describeRunFailure(404, null).kind).toBe("unreachable");
    expect(describeRunFailure(500, "pipeline exploded")).toEqual({ kind: "pipeline", message: "pipeline exploded" });
    expect(describeRunFailure(502, null).message).toContain("502");
  });
});

