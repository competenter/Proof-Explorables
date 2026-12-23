// Explanation. Deterministic templates for
// verdict-critical content; AI prose optional enrichment, failure-isolated.
// Explanations are downstream: they read finished verification state and have
// no write path to it. Templates ground every statement in actual check data.

import type {
  Claim,
  Explanation,
  ExplanationDraft,
  EvidenceSpan,
  Relationship,
  VerificationResult,
} from "../../core/domain/index.js";
import { explanationId } from "../../core/domain/index.js";
import type { AIExplainer } from "../../core/domain/index.js";

function verdictNoun(v: VerificationResult["verdict"]): string {
  return v; // frozen uppercase verdict strings everywhere
}

/**
 * Template explanation — grounded in actual check records and slots, never
 * hard-coded to the fixture. Same machinery works from structured state.
 */
export function templateExplanation(
  claim: Claim,
  result: VerificationResult,
  relationships: Relationship[],
  _spans: EvidenceSpan[],
): string {
  const verdict = verdictNoun(result.verdict);
  const rels = relationships.filter((r) => r.claim_id === claim.claim_id);

  if (verdict === "UNSUPPORTED") {
    return "No relevant evidence found in the provided corpus. This claim is not verified.";
  }
  if (verdict === "NOT_CHECKABLE") {
    return `Not checkable: ${claim.excluded_reason ?? "excluded claim type"}. No verification ran.`;
  }

  // Numeric side-by-side from real check records (: the Magic Moment beat).
  const numericMismatch = result.check_records.find(
    (r) => r.check === "numeric_equality" && r.result === "mismatch",
  );
  if (numericMismatch && verdict === "CONTRADICTED") {
    const cs = numericMismatch.claim_slot;
    const es = numericMismatch.evidence_slot;
    const claimVal = cs.kind === "number" ? `${cs.value}${cs.unit}` : "?";
    const spanVal = es && es.kind === "number" ? `${es.value}${es.unit}` : "?";
    return `The cited source reports ${spanVal}, which conflicts with the ${claimVal} stated in the document.`;
  }

  const entityMismatch = result.check_records.find(
    (r) => r.check === "entity_equality" && r.result === "mismatch",
  );
  if (entityMismatch && verdict === "CONTRADICTED") {
    const cs = entityMismatch.claim_slot;
    const es = entityMismatch.evidence_slot;
    if (cs.kind === "entity" && es !== null && es.kind === "entity") {
      // The record's detail is machine-written "<claim raw> vs <span raw>"; prefer
      // those original spellings over the lowercased normalized slot keys.
      const [claimRaw, spanRaw, ...extra] = entityMismatch.detail.split(" vs ");
      const exact = extra.length === 0 && claimRaw !== undefined && spanRaw !== undefined;
      return `The cited source refers to ${exact ? spanRaw : es.normalized}, which conflicts with ${exact ? claimRaw : cs.normalized} stated in the document.`;
    }
  }

  // The evidence quote is shown beside the explanation; never restate it here.
  if (verdict === "CONTRADICTED") {
    const contraRel = rels.find((r) => r.relationship_type === "contradicts");
    return contraRel?.mismatch_type === "negation"
      ? "The cited source states the opposite of the claim."
      : "The cited source conflicts with a material part of the claim.";
  }

  if (verdict === "PARTIALLY_SUPPORTED") {
    const remainderText = (result.remainder ?? []).join("; ") || "part of the claim";
    // Remainder parts are verbatim claim text and may already end in punctuation.
    const stop = /[.!?"'”]$/.test(remainderText) ? "" : ".";
    return `Evidence covers part of the claim, not all of it. Not covered: ${remainderText}${stop}`;
  }

  if (verdict === "INSUFFICIENT") {
    const reasons = rels
      .filter((r) => r.relationship_type === "related_insufficient")
      .map((r) => r.insufficiency_reason)
      .filter((r): r is string => r !== null);
    const uniq = [...new Set(reasons)];
    return `Relevant evidence exists but does not entail or contradict the claim (${uniq.join("; ") || "near-miss evidence"}).`;
  }

  // SUPPORTED — grounded in the threshold record when the claim has one.
  const th = result.check_records.find((r) => r.check === "numeric_threshold" && r.result === "match");
  if (th !== undefined && th.claim_slot.kind === "number" && th.evidence_slot?.kind === "number") {
    const { claim_slot: c, evidence_slot: e } = th;
    return `The cited span entails the entire claim: it reports ${e.value}${e.unit}, above the ${c.value}${c.unit} threshold.`;
  }
  return "The cited span entails the entire claim.";
}

/**
 * Generate the Explanation for one claim: template always; AI prose merged as
 * optional enrichment. AI failure never blocks results.
 */
export async function generateExplanation(
  claim: Claim,
  result: VerificationResult,
  relationships: Relationship[],
  spans: EvidenceSpan[],
  order: number,
  now: string,
  ai: AIExplainer | null,
): Promise<Explanation> {
  let body = templateExplanation(claim, result, relationships, spans);
  let origin: Explanation["origin"] = "template";
  let templateId: string | null = `tpl_${result.verdict.toLowerCase()}`;

  if (ai !== null) {
    try {
      const draft: ExplanationDraft | null = await ai.explain(result, relationships, spans);
      if (draft !== null && typeof draft.body === "string" && draft.body.trim().length > 0) {
        body = draft.body.trim();
        origin = "ai";
        templateId = null;
      }
    } catch {
      // Template fallback persists; results unaffected.
    }
  }

  return {
    explanation_id: explanationId(order),
    claim_id: claim.claim_id,
    verdict: result.verdict,
    body,
    origin,
    template_id: templateId,
    generated_at: now,
  };
}
