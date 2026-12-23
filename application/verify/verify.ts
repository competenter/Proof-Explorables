// Verification orchestration — stages 5–10. Wires retrieval,
// gates, capture, classification, construction, and reduction per claim.

import type {
  AIClassifier,
  Claim,
  EvidenceSpan,
  Relationship,
  Source,
  VerificationResult,
} from "../../core/domain/index.js";
import { assertUniquePairs } from "../../core/relationships/index.js";
import { reduce } from "../../core/verdict/index.js";
import { runGates } from "../../core/evidence/index.js";
import { gatesFor, constructRelationship } from "../../core/relationships/index.js";
import type { EntityNormalizer } from "../../core/domain/index.js";
import type { Retriever } from "../../adapters/retrieval/index.js";

export interface VerifyDeps {
  retriever: Retriever;
  classifier: AIClassifier;
  normalizer: EntityNormalizer;
  sources: Source[];
}

export interface ClaimVerification {
  claim: Claim;
  spans: EvidenceSpan[]; // verified spans for this claim (capture order)
  quarantined: EvidenceSpan[]; // audit trail only
  relationships: Relationship[];
  result: VerificationResult | null; // null only for NOT_CHECKABLE
}

/**
 * Verify one claim: retrieval → capture/gates → scope → classification →
 * construction (frozen precedence) → reduction. NOT_CHECKABLE short-circuits
 * before retrieval.
 */
export async function verifyClaim(
  claim: Claim,
  deps: VerifyDeps,
  now: string,
): Promise<ClaimVerification> {
  if (!claim.checkable) {
    return { claim, spans: [], quarantined: [], relationships: [], result: null };
  }

  const candidates = deps.retriever.retrieve(claim);
  const spans: EvidenceSpan[] = [];
  const quarantined: EvidenceSpan[] = [];
  const relationships: Relationship[] = [];
  let relOrder = 0;

  for (const candidate of candidates) {
    const source = deps.sources.find((s) => s.source_id === candidate.source_id);
    const gate = runGates(claim, candidate, source, now);
    if (gate.quarantined !== null) quarantined.push(gate.quarantined);
    if (gate.span === null) continue; // capture failed or filtered
    if (!gate.relevant) continue; // relevance gate: never a relationship
    spans.push(gate.span);

    const gates = gatesFor(claim, gate.span, gate.scope, deps.normalizer);
    let classification = null;
    try {
      classification = await deps.classifier.classifyRelationship(claim, gate.span, gate.scope);
    } catch {
      classification = null; // → related_insufficient/classifier_failed
    }
    classification = sanitizeClassification(classification);

    // One classification per (claim, span); construction validates precedence.
    const rel = constructRelationship(claim, gate.span, gates, classification, ++relOrder);
    if (!relationships.some((r) => r.evidence_id === rel.evidence_id)) {
      relationships.push(rel);
    } else {
      relOrder--; // reject duplicate pair
    }
  }

  assertUniquePairs(relationships);
  const result = reduce(claim, relationships, spans);
  return { claim, spans, quarantined, relationships, result };
}

/** Validation-boundary pass for classifier output. */
function sanitizeClassification(raw: unknown): import("../../core/domain/index.js").RelationshipClassification | null {
  if (raw === null || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const t = r["relationship_type"];
  if (typeof t !== "string") return null;
  if (!["supports", "partially_supports", "contradicts", "related_insufficient"].includes(t)) return null;
  const out: import("../../core/domain/index.js").RelationshipClassification = {
    relationship_type: t as import("../../core/domain/index.js").RelationshipClassification["relationship_type"],
  };
  if (typeof r["insufficiency_reason"] === "string") out.insufficiency_reason = r["insufficiency_reason"];
  if (Array.isArray(r["entailed_parts"])) {
    out.entailed_parts = r["entailed_parts"].filter((x): x is number => typeof x === "number");
  }
  return out;
}

/** Snapshot a span's verification_state after reduction. */
export function snapshotSpanState(span: EvidenceSpan, verdict: VerificationResult["verdict"]): EvidenceSpan {
  return { ...span, verification_state: verdict };
}
