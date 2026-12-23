// Admissibility gates. Candidate → admissible relationship
// candidate. Gates are total functions: capture → relevance → scope.

import type { Claim, Source } from "../domain/index.js";
import type { Candidate } from "../../adapters/retrieval/retrieval.js";
import { captureSpan } from "../provenance/capture.js";
import { spanSlots, topicality, personClassPresent } from "../mechanical/checks.js";
import { scopeCheck } from "../mechanical/scope.js";

export interface GateOutcome {
  /** Verified span when capture succeeded; null otherwise (quarantined/dropped). */
  span: import("../domain/index.js").EvidenceSpan | null;
  /** Quarantine record when capture failed but was persisted for audit. */
  quarantined: import("../domain/index.js").EvidenceSpan | null;
  /** Relevance-gate pass/fail. */
  relevant: boolean;
  scope: import("../domain/ports.js").ScopeResult;
}

/**
 * Relevance gate (, frozen definition): candidate shares ≥1
 * slot-compatible token with the claim, OR is a BM25 hit above a lexical
 * topicality floor. Rank alone cannot pass an off-topic candidate (:
 * rank never becomes support — it may not even smuggle irrelevance in).
 * Deterministic.
 */
const BM25_TOPICALITY_FLOOR = 0.3;

/** Does this claim name a person (person-shaped entity slot)? */
function claimHasPerson(claim: Claim): boolean {
  return claim.slots.entities.some((e) => {
    const words = e.raw.split(/\s+/);
    return words.length >= 2 && words.length <= 3;
  });
}
export function relevanceGate(claim: Claim, candidate: Candidate): boolean {
  const sent = candidate.sentence_text;
  // 1. Slot-class compatibility (uniform for bm25 + exhaustive_scan; so
  //    slot-bearing near-misses like the 41% distractor are always surfaced,
  //).
  const want = new Set<string>();
  for (const n of claim.slots.numbers) want.add(n.unit === "%" ? "percent" : "number");
  if (claim.slots.entities.length > 0) want.add("entity");
  if (claim.slots.dates.length > 0) want.add("date");
  if (want.has("percent") && /\d[\d,]*(?:\.\d+)?\s?(?:%|percent)/i.test(sent)) return true;
  if (want.has("number") && /\d/.test(sent)) return true;
  // Person class on BOTH sides: claim names a person → span must mention one
  // (headings have no person class and cannot pass on the entity kind).
  if (want.has("entity")) {
    if (claimHasPerson(claim) ? personClassPresent(sent) : true) return true;
  }
  if (want.has("date") && /\b(?:19|20)\d{2}\b/.test(sent)) return true;
  // 2. Lexical fallback for BM25 hits (rank is not topicality;).
  if (candidate.retrieval.method === "bm25") {
    return topicality(claim.normalized_text, sent) >= BM25_TOPICALITY_FLOOR;
  }
  return false;
}

/** Compute the ScopeResult for a (claim, candidate) pair. */
export function scopeFor(claim: Claim, candidate: Candidate): import("../domain/ports.js").ScopeResult {
  const spanQuals = spanSlots(candidate.sentence_text).qualifiers;
  return scopeCheck(claim.slots.qualifiers, spanQuals);
}

/**
 * Run the full gate chain for one candidate. Capture failure returns the
 * quarantined span (persisted for audit); relevance failure filters (never a
 * relationship — "irrelevant" is not a relationship,).
 */
export function runGates(
  claim: Claim,
  candidate: Candidate,
  source: Source | undefined,
  now: string,
): GateOutcome {
  if (source === undefined) {
    return { span: null, quarantined: null, relevant: false, scope: { outcome: "not_applicable", claim_qualifiers: [], span_qualifiers: [] } };
  }
  const outcome = captureSpan(
    {
      claim_id: claim.claim_id,
      source,
      char_start: candidate.char_start,
      char_end: candidate.char_end,
      proposed_quote: candidate.sentence_text,
      retrieval: candidate.retrieval,
      capture_method: candidate.retrieval.method === "exhaustive_scan" ? "exhaustive_scan" : "ai_proposed",
      captured_at: now,
    },
  );
  if (outcome.span === null) {
    return {
      span: null,
      quarantined: null,
      relevant: false,
      scope: { outcome: "not_applicable", claim_qualifiers: [], span_qualifiers: [] },
    };
  }
  const relevant = relevanceGate(claim, candidate);
  const scope = scopeFor(claim, candidate);
  return { span: outcome.span, quarantined: null, relevant, scope };
}
