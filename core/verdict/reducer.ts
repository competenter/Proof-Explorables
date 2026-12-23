// Verdict reducer. Pure, synchronous, no I/O, no clock.
// The AI never calls the reducer and is never called by it. NOT_CHECKABLE
// never enters (assigned at type detection, pre-retrieval).
// Frozen derivation table: contradiction dominates; no upgrade paths.

import type {
  Claim,
  EvidenceSpan,
  MechanicalCheckRecord,
  Relationship,
  VerificationResult,
} from "../domain/index.js";
import { assertDomain } from "../domain/index.js";

/**
 * reduce(claim, relationships, spans) → VerificationResult.
 * Pure function of its inputs; deterministic; independently unit-testable.
 */
export function reduce(
  claim: Claim,
  relationships: Relationship[],
  spans: EvidenceSpan[],
): VerificationResult {
  assertDomain(claim.checkable, `NOT_CHECKABLE claim ${claim.claim_id} must never enter the reducer (§10.1)`);

  // All relationships must reference verified spans.
  const spanById = new Map(spans.map((s) => [s.evidence_id, s]));
  for (const r of relationships) {
    const span = spanById.get(r.evidence_id);
    assertDomain(span !== undefined, `relationship ${r.relationship_id} references unknown span ${r.evidence_id}`);
    assertDomain(span.provenance_status === "verified", `relationship ${r.relationship_id} references non-verified span ${r.evidence_id}`);
    assertDomain(r.claim_id === claim.claim_id, `relationship ${r.relationship_id} belongs to ${r.claim_id}, not ${claim.claim_id}`);
  }

  // assertions.
  for (const r of relationships) {
    if (r.relationship_type === "partially_supports") {
      assertDomain(
        r.atomic_support !== null &&
          r.atomic_support.parts.length > 0 &&
          r.atomic_support.parts.length < claim.atomic_parts.length,
        `partially_supports ${r.relationship_id} must cover a strict subset of atomic parts`,
      );
    }
    if (r.relationship_type === "contradicts") {
      assertDomain(
        r.mechanical_checks.length > 0 || r.reasoning_basis === "ai_entailment",
        `contradicts ${r.relationship_id} requires a mechanical record or ai_entailment basis`,
      );
    }
    if (r.relationship_type === "supports" && claim.atomic_parts.length >= 2) {
      assertDomain(
        r.atomic_support !== null && r.atomic_support.parts.length === claim.atomic_parts.length,
        `supports ${r.relationship_id} on a multi-part claim must cover all parts`,
      );
    }
    if (r.relationship_type === "related_insufficient") {
      assertDomain(
        r.insufficiency_reason !== null && r.insufficiency_reason.length > 0,
        `related_insufficient ${r.relationship_id} requires insufficiency_reason`,
      );
    }
  }

  const contradicts = relationships.filter((r) => r.relationship_type === "contradicts");
  const supports = relationships.filter((r) => r.relationship_type === "supports");
  const partials = relationships.filter((r) => r.relationship_type === "partially_supports");
  const insufficient = relationships.filter((r) => r.relationship_type === "related_insufficient");

  // ---- Frozen derivation table ----
  let verdict: VerificationResult["verdict"];
  let conflictFlag = false;
  let remainder: string[] | null = null;

  if (contradicts.length > 0) {
    verdict = "CONTRADICTED";
    conflictFlag = supports.length > 0 || partials.length > 0;
  } else if (supports.length > 0) {
    verdict = "SUPPORTED";
  } else if (partials.length > 0) {
    verdict = "PARTIALLY_SUPPORTED";
    // Remainder = claim.atomic_parts − ⋃ entailed parts; must be non-empty.
    const entailed = new Set<number>();
    for (const p of partials) {
      for (const idx of p.atomic_support?.parts ?? []) entailed.add(idx);
    }
    const rem = claim.atomic_parts.filter((_, i) => !entailed.has(i));
    assertDomain(rem.length > 0, `PARTIALLY_SUPPORTED ${claim.claim_id} produced an empty remainder`);
    remainder = rem;
  } else if (insufficient.length > 0) {
    verdict = "INSUFFICIENT";
  } else {
    verdict = "UNSUPPORTED"; // the empty span-set is the labeled result
  }

  // Projected check records from the relationship set.
  const checkRecords: MechanicalCheckRecord[] = relationships.flatMap((r) => r.mechanical_checks);

  return {
    claim_id: claim.claim_id,
    verdict,
    conflict_flag: conflictFlag,
    remainder,
    check_records: checkRecords,
    relationship_ids: relationships.map((r) => r.relationship_id),
  };
}

/** Ribbon counts: derived, never primary. */
export function ribbonFrom(results: VerificationResult[], claims: Claim[]): import("../domain/index.js").Ribbon {
  const ribbon = {
    total: claims.length,
    supported: 0,
    partially_supported: 0,
    contradicted: 0,
    insufficient: 0,
    unsupported: 0,
    not_checkable: 0,
  };
  for (const c of claims) {
    if (!c.checkable) {
      ribbon.not_checkable++;
      continue;
    }
    const r = results.find((x) => x.claim_id === c.claim_id);
    assertDomain(r !== undefined, `missing verification result for claim ${c.claim_id}`);
    if (r.verdict === "SUPPORTED") ribbon.supported++;
    else if (r.verdict === "PARTIALLY_SUPPORTED") ribbon.partially_supported++;
    else if (r.verdict === "CONTRADICTED") ribbon.contradicted++;
    else if (r.verdict === "INSUFFICIENT") ribbon.insufficient++;
    else if (r.verdict === "UNSUPPORTED") ribbon.unsupported++;
    else if (r.verdict === "NOT_CHECKABLE") ribbon.not_checkable++;
  }
  return ribbon;
}
