// Mechanical check tests: numbers, entities, dates, scope,
// and the frozen precedence that keeps the 41% distractor from becoming
// support for the 42% claim.

import { describe, it, expect } from "vitest";
import {
  extractNumbers,
  extractEntities,
  extractDates,
  extractQualifiersViaRegistry,
  scopeCheck,
  spanSlots,
  numericCheck,
  numericThresholdCheck,
  entityCheck,
  dateCheck,
  runMechanicalChecks,
  isPersonSlot,
  registryLookup,
} from "../core/mechanical/index.js";
import { constructRelationship } from "../core/relationships/index.js";
import type { Claim, EntitySlot, EvidenceSpan, NumberSlot } from "../core/domain/index.js";
import type { EntityNormalizer, ScopeResult } from "../core/domain/index.js";
import { reduce } from "../core/verdict/index.js";

const normalizer: EntityNormalizer = {
  normalize(name: string): string {
    return name
      .replace(/^(?:Dr|Mr|Mrs|Ms|Prof)\.?\s+/i, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, "")
      .replace(/\s+/g, " ")
      .trim();
  },
};

describe("number extraction (§7.5)", () => {
  it("extracts percents with value+unit+raw (no \\b-after-% bug)", () => {
    const nums = extractNumbers("reduced ER visits by 42% among patients");
    expect(nums).toHaveLength(1);
    const n = nums[0]!;
    expect(n.value).toBe(42);
    expect(n.unit).toBe("%");
    expect(n.raw).toBe("42%");
    expect(n.role).toBe("magnitude");
  });

  it("normalizes direction from surrounding verbs", () => {
    const down = extractNumbers("ER utilization fell 41% in the county");
    expect(down[0]?.direction).toBe("decrease");
    const up = extractNumbers("revenue increased 12% year over year");
    expect(up[0]?.direction).toBe("increase");
    const flat = extractNumbers("the total was 50%");
    expect(flat[0]?.direction).toBe("none");
  });

  it("extracts thousands separators (3,400) as one number", () => {
    const nums = extractNumbers("served 3,400 patients in 2026");
    expect(nums).toHaveLength(1);
    expect(nums[0]?.value).toBe(3400);
    expect(nums[0]?.raw).toBe("3,400");
  });

  it("extracts currency with magnitude suffixes", () => {
    const nums = extractNumbers("the budget was $1.2M and $3,400 in fees");
    expect(nums.map((n) => [n.value, n.unit])).toContainEqual([1_200_000, "$"]);
    expect(nums.map((n) => [n.value, n.unit])).toContainEqual([3400, "$"]);
  });

  it("does not treat years as magnitude numbers (date-domain, §9.3)", () => {
    const nums = extractNumbers("served 3,400 patients in 2026 across nine counties");
    const year = nums.find((n) => n.value === 2026);
    expect(year).toBeUndefined();
  });

  it("spelled numbers with count nouns become count_of slots (entity domain)", () => {
    const nums = extractNumbers("served patients across twelve counties");
    const n = nums[0];
    expect(n?.role).toBe("count_of");
    expect(n?.value).toBe(12);
    expect(n?.count_noun).toBe("counties");
  });
});

describe("entity extraction (§7.5)", () => {
  it("extracts honorific names", () => {
    const ents = extractEntities("Dr. Elena Vasquez, the medical director, praised the results.");
    expect(ents.some((e) => e.raw.includes("Elena") && e.raw.includes("Vasquez"))).toBe(true);
  });

  it("default normalization strips honorifics, case, punctuation", () => {
    const ents = extractEntities("Quotes from Dr. Marcus Webb today.");
    const webb = ents.find((e) => e.raw.includes("Webb"));
    expect(webb).toBeDefined();
    expect(normalizer.normalize(webb!.raw)).toBe("marcus webb");
  });
});

describe("date extraction (§7.5) — flag-only domain", () => {
  it("extracts 'in <year>' and 'by <year>' with ISO year precision", () => {
    const d1 = extractDates("adopted statewide by 2027");
    expect(d1[0]?.iso).toBe("2027");
    expect(d1[0]?.direction).toBe("by");
    const d2 = extractDates("patients served in 2026");
    expect(d2[0]?.iso).toBe("2026");
    expect(d2[0]?.direction).toBe("in");
  });

  it("date check results are only match/flag/not_applicable — never decisive (Stage 0 case F)", () => {
    const claim = mkNumClaim(
      "served 3,400 patients in 2026",
      [{ value: 3400, unit: "", raw: "3,400", role: "magnitude", count_noun: null, direction: "none" }],
      [],
      [{ raw: "in 2026", iso: "2026", precision: "year", direction: "in" }],
    );
    const recs = dateCheck(claim, "The ledger records 3,400 unique patients served in 2018.");
    expect(recs).toHaveLength(1);
    expect(["match", "flag", "not_applicable"]).toContain(recs[0]?.result);
    expect(recs[0]?.result).toBe("flag"); // 2018 span vs 2026 claim → visible flag
    expect(recs[0]?.decisive).toBe(false);
  });
});

describe("numeric check (§9.1)", () => {
  it("42% vs 24% → decisive mismatch (the Magic Moment mechanic)", () => {
    const claim = mkNumClaim("reduced visits by 42%", [{ value: 42, unit: "%", raw: "42%", role: "magnitude", count_noun: null, direction: "decrease" }], [], []);
    const out = numericCheck(claim, "Mobile clinics reduced ER visits by 24% among participating clinics.");
    expect(out.forcedContradicts).toBe(true);
    const rec = out.records.find((r) => r.result === "mismatch");
    expect(rec?.decisive).toBe(true);
    expect(rec?.claim_slot).toEqual({ kind: "number", value: 42, unit: "%" });
    expect(rec?.evidence_slot).toEqual({ kind: "number", value: 24, unit: "%" });
  });

  it("equal values → match (not decisive; match never forces supports)", () => {
    const claim = mkNumClaim("fell by 41%", [{ value: 41, unit: "%", raw: "41%", role: "magnitude", count_noun: null, direction: "decrease" }], [], []);
    const out = numericCheck(claim, "ER utilization fell 41% in the comparison county.");
    expect(out.forcedContradicts).toBe(false);
    expect(out.records.some((r) => r.result === "match")).toBe(true);
  });

  it("different direction classes are not comparable (no cross-direction mismatch)", () => {
    const claim = mkNumClaim("fell by 24%", [{ value: 24, unit: "%", raw: "24%", role: "magnitude", count_noun: null, direction: "decrease" }], [], []);
    const out = numericCheck(claim, "usage rose by 24% after the change.");
    expect(out.forcedContradicts).toBe(false);
  });

  it("threshold claim: 87% > 80% satisfies numeric_threshold; threshold number excluded from equality", () => {
    const claim = mkNumClaim("Over 80% of respondents rated the program positively.", [{ value: 80, unit: "%", raw: "80%", role: "magnitude", count_noun: null, direction: "none" }], [], []);
    const out = numericThresholdCheck(claim, "87% of respondents rated the service \"good\" or \"excellent\".");
    expect(out.satisfied).toBe(true);
    const eq = numericCheck(claim, "87% of respondents rated the service \"good\" or \"excellent\".");
    expect(eq.forcedContradicts).toBe(false); // 80 never compared against 87
  });

  it("below-threshold span → numeric_threshold mismatch recorded (non-decisive)", () => {
    const claim = mkNumClaim("Over 80% of respondents rated the program positively.", [{ value: 80, unit: "%", raw: "80%", role: "magnitude", count_noun: null, direction: "none" }], [], []);
    const out = numericThresholdCheck(claim, "Only 60% rated the service positively.");
    expect(out.satisfied).toBe(false);
    expect(out.records[0]?.decisive).toBe(false); // threshold never forces contradicts
  });
});

describe("entity check (§9.2) — Vasquez/Webb frozen cases", () => {
  it("Elena Vasquez vs Marcus Webb → decisive mismatch", () => {
    const claim = mkNumClaim("Dr. Elena Vasquez praised the results.", [], [{ raw: "Elena Vasquez", normalized: "elena vasquez" }], []);
    const out = entityCheck(claim, "Dr. Marcus Webb praised the results of a different program.", normalizer);
    expect(out.forcedContradicts).toBe(true);
  });

  it("count_of twelve vs nine counties → decisive mismatch (claim 5)", () => {
    const claim = mkNumClaim("across twelve counties", [{ value: 12, unit: "", raw: "twelve counties", role: "count_of", count_noun: "counties", direction: "none" }], [], []);
    const out = entityCheck(claim, "served across nine counties in 2026", normalizer);
    expect(out.forcedContradicts).toBe(true);
  });

  it("count_of 12 vs 12 → match", () => {
    const claim = mkNumClaim("across twelve counties", [{ value: 12, unit: "", raw: "twelve counties", role: "count_of", count_noun: "counties", direction: "none" }], [], []);
    const out = entityCheck(claim, "served across twelve counties", normalizer);
    expect(out.forcedContradicts).toBe(false);
  });

  it("same person, honorific variant → match (normalizer injected)", () => {
    const claim = mkNumClaim("Dr. Elena Vasquez spoke.", [], [{ raw: "Elena Vasquez", normalized: "elena vasquez" }], []);
    const out = entityCheck(claim, "According to Dr. Elena Vasquez, the pilot succeeded.", normalizer);
    expect(out.forcedContradicts).toBe(false);
    expect(out.records.some((r) => r.result === "match")).toBe(true);
  });

  it("person-slot filter: organization names are not person contradictions", () => {
    const org: EntitySlot = { raw: "Enrollment Totals", normalized: "enrollment totals" };
    expect(isPersonSlot(org)).toBe(false);
  });
});

describe("scope check (§9.4) — five frozen outcomes", () => {
  const q = (raw: string, cls: string) => ({ raw, kind: cls.startsWith("rating:") ? ("rating" as const) : ("population" as const), referent_class: cls });

  it("identical classes → full_coverage", () => {
    const r = scopeCheck([q("among enrolled patients", "program-participants")], [q("participating clinics", "program-participants")]);
    expect(r.outcome).toBe("full_coverage");
  });

  it("compound class covers member: {good,excellent} ⊇ excellent → broader", () => {
    const r = scopeCheck([q("excellent", "rating:excellent")], [q("good or excellent", "rating:{good,excellent}")]);
    expect(r.outcome).toBe("broader");
  });

  it("claim covers span's subset → narrower", () => {
    const r = scopeCheck([q("good or excellent", "rating:{good,excellent}")], [q("excellent", "rating:excellent")]);
    expect(r.outcome).toBe("narrower");
  });

  it("different populations → incompatible (program-participants vs comparison-county)", () => {
    const r = scopeCheck([q("among enrolled patients", "program-participants")], [q("comparison county", "comparison-county")]);
    expect(r.outcome).toBe("incompatible");
  });

  it("no qualifiers on either side → not_applicable", () => {
    const r = scopeCheck([], []);
    expect(r.outcome).toBe("not_applicable");
  });

  it("one-sided qualifiers → not_applicable (under-claim, never over-claim)", () => {
    const r = scopeCheck([q("among enrolled patients", "program-participants")], []);
    expect(r.outcome).toBe("not_applicable");
  });

  it("registry maps the frozen fixture qualifiers", () => {
    expect(registryLookup("among enrolled patients")).toBe("program-participants");
    expect(registryLookup("in the comparison county")).toBe("comparison-county");
    expect(registryLookup("excellent")).toBe("rating:excellent");
    expect(registryLookup("good or excellent")).toBe("rating:{good,excellent}");
    expect(registryLookup("positively")).toBe("rating:{good,excellent}");
  });

  it("clause-local extraction: prepositional windows are tested per clause", () => {
    // "in the comparison county" window stops at the clause boundary; the bare
    // "enrolled patients" outside a preposition is caught by the rating/surface
    // path only when a registered surface form occurs.
    const quals = extractQualifiersViaRegistry("ER utilization fell 41% in the comparison county.");
    expect(quals.some((x) => x.referent_class === "comparison-county")).toBe(true);
    expect(quals.some((x) => x.referent_class === "program-participants")).toBe(false);
  });
});

describe("THE 41% DISTRACTOR — frozen precedence end-to-end (§14, Stage 1 §12)", () => {
  it("42% claim vs 41% comparison-county span → related_insufficient via mechanical_scope_check, never supports/contradicts", () => {
    const claim = mkNumClaim(
      "The mobile clinic program reduced emergency-room visits by 42% among enrolled patients.",
      [{ value: 42, unit: "%", raw: "42%", role: "magnitude", count_noun: null, direction: "decrease" }],
      [],
      [],
      "among enrolled patients",
    );
    const scope: ScopeResult = {
      outcome: "incompatible",
      claim_qualifiers: ["program-participants"],
      span_qualifiers: ["comparison-county"],
    };
    const bundle = runMechanicalChecks(claim, "ER utilization fell 41% in the comparison county.", scope, normalizer);
    expect(bundle.numericMismatch).toBe(true); // 41 ≠ 42 fired...
    expect(bundle.scope.outcome).toBe("incompatible"); // ...but scope blocks it

    const rel = constructRelationship(claim, mkSpan("ev_d1"), bundle, null, 1);
    expect(rel.relationship_type).toBe("related_insufficient");
    expect(rel.reasoning_basis).toBe("mechanical_scope_check");
    expect(rel.insufficiency_reason).toContain("scope-incompatible");
    // The numeric mismatch is recorded but NOT decisive (audit trail intact).
    const numRec = rel.mechanical_checks.find((r) => r.check === "numeric_equality" && r.result === "mismatch");
    expect(numRec).toBeDefined();
    expect(numRec?.decisive).toBe(false);

    // Reducer: insufficient-only → INSUFFICIENT (never CONTRADICTED via distractor).
    const result = reduce(claim, [rel], [mkSpan("ev_d1")]);
    expect(result.verdict).toBe("INSUFFICIENT");
  });
});

describe("check runner — record integrity", () => {
  it("span-side slot extraction uses the same frozen extractors (one path)", () => {
    const slots = spanSlots("reduced ER visits by 24% among participating clinics");
    expect(slots.numbers[0]?.value).toBe(24);
    expect(slots.qualifiers.some((q) => q.referent_class === "program-participants")).toBe(true);
  });
});

// ---- helpers ----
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
    retrieval: { method: "exhaustive_scan", score: 0, rank: 0 },
    capture_meta: { captured_at: "t", capture_method: "exhaustive_scan" },
    verification_state: null,
  };
}

function mkNumClaim(
  text: string,
  numbers: NumberSlot[],
  entities: EntitySlot[],
  dates: { raw: string; iso: string; precision: "year" | "month" | "day"; direction: "by" | "in" | "since" | "none" }[],
  qualifierRaw?: string,
): Claim {
  return {
    claim_id: "cl_0001",
    document_id: "doc_x",
    locator: { page: null, section: null, para_index: 0, char_start: 0, char_end: text.length, kind: "coarse", flags: [] },
    original_text: text,
    normalized_text: text,
    claim_type: numbers.length > 0 ? "numerical" : "factual",
    excluded_reason: null,
    checkable: true,
    atomic_parts: [text],
    slots: {
      numbers,
      entities,
      dates,
      qualifiers: qualifierRaw ? extractQualifiersViaRegistry(qualifierRaw) : [],
    },
    source_sentence_hash: "sha256:x",
    extraction_meta: { proposal_source: "ai", re_anchored: true, feature_verified: true },
  };
}
