// Relationship construction. Frozen precedence:
//   entity > scope-incompatibility > numeric > date-flag > classifier
// A mechanical mismatch forces `contradicts`; scope incompatibility forces
// `related_insufficient` and blocks numeric-driven contradiction (the 41%
// distractor rule). A mechanical match never forces `supports`. The classifier
// classifies within the enum, gated by all mechanical results.

import type {
  Claim,
  EvidenceSpan,
  MismatchType,
  Relationship,
  ReasoningBasis,
  RelationshipType,
} from "../domain/index.js";
import { relationshipId, assertDomain } from "../domain/index.js";
import type { RelationshipClassification, ScopeResult } from "../domain/ports.js";
import type { GateBundle } from "../mechanical/checks.js";
import { runMechanicalChecks } from "../mechanical/checks.js";

export interface ClassifierOutcome {
  /** Which span this classification belongs to. */
  evidence_id: string;
  classification: RelationshipClassification | null; // null → classifier_failed
}

/**
 * Construct one Relationship for a (claim, verified span) pair, applying the
 * frozen precedence. `classification` is the validated AI output (or null on
 * classifier failure). Throws DomainAssertionError on structural violations.
 */
export function constructRelationship(
  claim: Claim,
  span: EvidenceSpan,
  gates: GateBundle,
  classification: RelationshipClassification | null,
  order: number,
): Relationship {
  const rec = (check: string) => gates.records.filter((r) => r.check === check);
  const allRecords = gates.records; // full record set rides the relationship

  // ---- Frozen precedence ----

  // 1. ENTITY mismatch → contradicts (entity domain: persons + count_of).
  if (gates.entityMismatch) {
    const decisive = allRecords.filter(
      (r) => r.result === "mismatch" &&
        (r.check === "entity_equality" || (r.check === "numeric_equality" && r.claim_slot.kind === "entity")),
    );
    return build(claim, span, "contradicts", "mechanical_entity_check", decisive, "entity", order, null, null, allRecords);
  }

  // Negation cue ("was flat" vs asserted change, same referent) → contradicts.
  if (gates.negationMismatch && !gates.numericFired) {
    const decisive = allRecords.filter((r) => r.decisive && r.detail.includes("flat"));
    return build(claim, span, "contradicts", "mechanical_entity_check", decisive, "negation", order, null, null, allRecords);
  }

  // 2. SCOPE incompatibility → related_insufficient; blocks numeric contradiction.
  if (gates.scope.outcome === "incompatible") {
    const scopeRecs = rec("scope_check");
    const numericRecs = rec("numeric_equality").filter((r) => r.result !== "not_applicable");
    // The numeric record is recorded but NOT decisive here (distractor rule).
    for (const r of numericRecs) r.decisive = false;
    const insufficiency = numericRecs.some((r) => r.result === "mismatch")
      ? "relevant but scope-incompatible (and numerically incompatible)"
      : "relevant but scope-incompatible";
    return build(
      claim, span, "related_insufficient", "mechanical_scope_check",
      scopeRecs, "scope", order, insufficiency, null, allRecords,
    );
  }

  // 3. NUMERIC mismatch — only for a scope-ADJUDICABLE pair:
  //    scope fired (full/narrower/broader) or no qualifiers on either side.
  //    A one-sided qualifier (span bears none of the claim's) is not
  //    adjudicable — the numeric record stays, non-decisive.
  const scopeAdjudicable =
    gates.scope.outcome === "full_coverage" ||
    gates.scope.outcome === "narrower" ||
    gates.scope.outcome === "broader" ||
    (gates.scope.outcome === "not_applicable" && gates.scope.span_qualifiers.length === 0);
  if (gates.numericMismatch && scopeAdjudicable) {
    const decisive = rec("numeric_equality").filter((r) => r.result === "mismatch");
    return build(claim, span, "contradicts", "mechanical_number_check", decisive, "numerical", order, null, null, allRecords);
  }

  // 4. DATE flag → never decides; falls through to classifier.

  // 5. CLASSIFIER — gated by mechanics: may not contradict a mechanical
  //    mismatch (none survived above), may not upgrade insufficiency.
  if (classification === null) {
    return build(
      claim, span, "related_insufficient", "ai_entailment",
      [], "none", order, "classifier_failed", null, allRecords,
    );
  }

  // Normalize the classification against the claim's atomic parts:
  // - `supports` without explicit parts ⇒ full coverage; incomplete coverage
  //   is honestly coerced to partially_supports (ai_partial_entailment).
  // - `partially_supports` covering ALL parts should have been supports
  //   ⇒ coerced to supports. Partial is meaningless on single-part claims.
  const allParts = claim.atomic_parts.length;
  let proposed = classification.relationship_type;
  let entailed = classification.entailed_parts;
  let basis: ReasoningBasis = "ai_entailment";
  if (proposed === "supports") {
    const parts = entailed ?? Array.from({ length: allParts }, (_, i) => i);
    if (parts.length >= allParts) {
      entailed = Array.from({ length: allParts }, (_, i) => i);
    } else {
      proposed = "partially_supports";
      entailed = parts;
      basis = "ai_partial_entailment";
    }
  } else if (proposed === "partially_supports") {
    basis = "ai_partial_entailment";
    const parts = entailed ?? [];
    if (allParts === 1 || parts.length >= allParts) {
      proposed = "supports";
      basis = "ai_entailment";
      entailed = Array.from({ length: allParts }, (_, i) => i);
    } else {
      entailed = parts;
    }
  }

  // Threshold record (numeric_threshold) is NON-DECISIVE for support (
  // rule 5, frozen: a mechanical match never forces supports — provides
  // claim 8's SUPPORTED verdict via the cached classification instead). A
  // satisfied threshold DOES gate the classifier: an AI-proposed contradiction
  // against a threshold-matched span is demoted to related_insufficient (the
  // mechanical signal contradicts the AI's judgment; no support is ever
  // manufactured here, and the threshold record stays on the relationship).
  if (gates.thresholdSatisfied === true && proposed === "contradicts") {
    return build(
      claim, span, "related_insufficient", "mechanical_number_check",
      gates.records.filter((r) => r.check === "numeric_threshold"), "none", order,
      "mechanical threshold matched the span; the proposed contradiction is not supported by the record",
      null, allRecords,
    );
  }

  if (proposed === "contradicts") {
    return build(claim, span, "contradicts", "ai_entailment", [], "negation", order, null, null, allRecords);
  }
  if (proposed === "supports") {
    return build(claim, span, "supports", basis, [], "none", order, null, entailed ?? null, allRecords);
  }
  if (proposed === "partially_supports") {
    return build(claim, span, "partially_supports", basis, [], "none", order, null, entailed ?? null, allRecords);
  }
  // related_insufficient from the classifier requires a reason.
  return build(
    claim, span, "related_insufficient", "ai_entailment", [], "none", order,
    classification.insufficiency_reason ?? "topically relevant; does not entail the claim or its negation",
    null, allRecords,
  );
}

function build(
  claim: Claim,
  span: EvidenceSpan,
  type: RelationshipType,
  basis: ReasoningBasis,
  decisiveRecords: import("../domain/index.js").MechanicalCheckRecord[],
  mismatch: MismatchType,
  order: number,
  insufficiency: string | null,
  entailedParts: number[] | null,
  allRecords: import("../domain/index.js").MechanicalCheckRecord[] = [],
): Relationship {
  if (type === "related_insufficient") {
    assertDomain(insufficiency !== null && insufficiency.length > 0, "related_insufficient requires an insufficiency_reason (§8.3)");
  }
  const rel: Relationship = {
    relationship_id: relationshipId(order),
    claim_id: claim.claim_id,
    evidence_id: span.evidence_id,
    relationship_type: type,
    reasoning_basis: basis,
    mechanical_checks: allRecords.length > 0 ? allRecords : decisiveRecords,
    atomic_support: entailedParts !== null ? { parts: entailedParts } : null,
    insufficiency_reason: insufficiency,
    mismatch_type: mismatch,
    explanation_ref: null,
  };
  validateRelationship(rel, claim, span);
  return rel;
}

/**
 * construction rules — hard validation before authoritative state.
 * `mechanical_checks` carries the full record set (: every fired check is
 * rendered); the DECISIVE records are those with `decisive: true`.
 */
export function validateRelationship(rel: Relationship, claim: Claim, span: EvidenceSpan): void {
  assertDomain(span.provenance_status === "verified", `relationship requires a VERIFIED span; ${span.evidence_id} is ${span.provenance_status}`);
  assertDomain(rel.claim_id === claim.claim_id, "relationship.claim_id must equal claim.claim_id");
  assertDomain(rel.evidence_id === span.evidence_id, "relationship.evidence_id must equal span.evidence_id");
  assertDomain(rel.reasoning_basis !== undefined, "reasoning_basis is required");
  if (rel.relationship_type === "related_insufficient") {
    assertDomain(rel.insufficiency_reason !== null && rel.insufficiency_reason.length > 0, "related_insufficient requires insufficiency_reason");
  }
  if (rel.relationship_type === "contradicts") {
    const decisive = rel.mechanical_checks.filter((r) => r.decisive);
    assertDomain(decisive.length > 0 || rel.reasoning_basis === "ai_entailment", "contradicts requires a DECISIVE mechanical record or ai_entailment basis (§10.3)");
  }
}

/** Unique-pair constraint across a claim's relationship set. */
export function assertUniquePairs(relationships: Relationship[]): void {
  const seen = new Set<string>();
  for (const r of relationships) {
    const key = `${r.claim_id}:${r.evidence_id}`;
    assertDomain(!seen.has(key), `duplicate (claim, evidence) pair: ${key}`);
    seen.add(key);
  }
}

/** Compute the GateBundle for a (claim, span) pair (wraps runMechanicalChecks). */
export function gatesFor(
  claim: Claim,
  span: EvidenceSpan,
  scope: ScopeResult,
  normalizer: import("../domain/ports.js").EntityNormalizer,
): GateBundle {
  return runMechanicalChecks(claim, span.quote, scope, normalizer);
}
