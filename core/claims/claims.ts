// Claim construction.
// AI proposes; mechanical re-anchors, feature-verifies types, validates
// decompositions, and assigns IDs. The AI never writes claim state directly.

import type {
  Claim,
  CanonicalDocument,
  ClaimType,
  ClaimProposal,
  ExcludedReason,
} from "../domain/index.js";
import { claimId, assertDomain } from "../domain/index.js";
import { locate } from "../provenance/capture.js";
import { canonicalize, textHash } from "../provenance/canonicalize.js";
import { extractSlots } from "../mechanical/extract.js";
import { registryLookup } from "../mechanical/scope.js";

/** Comparative-form feature: comparison requires one. */
const COMPARATIVE = /\b(?:more|less|fewer|greater|higher|lower|cheaper|faster)\s+[\w-]+\s+than\b|\w+er\s+than\b/i;
/** Prediction/exclusion features. */
const PREDICTION = /\b(?:we\s+expect|expects?|expecting|anticipat\w+|project(?:ed|s)?\s+that|will\s+likely|is\s+expected\s+to|forecast)\b/i;
const OPINION = /\b(?:in\s+my\s+(?:view|opinion)|arguably|i\s+believe|seems\s+like)\b/i;
const DEFINITION = /^(?:a|an|the)\s+[\w-]+\s+is\s+(?:defined\s+as|a|an|the)\b/i;
const NORMATIVE = /\b(?:should|must|ought\s+to)\b/i;

export interface ClaimConstructionLog {
  discarded: { proposal: string; reason: string }[];
  type_rederived: { anchor: string; from: ClaimType | null; to: ClaimType }[];
}

export interface ConstructedClaim {
  claim: Claim;
}

/**
 * Re-anchor a proposal's verbatim quote in the document's canonical_text (
 * step 2). Exact-or-C-normalized match; fail → discard + log.
 */
export function reAnchor(doc: CanonicalDocument, original: string): { start: number; end: number } | null {
  const canon = canonicalize(original);
  let idx = doc.canonical_text.indexOf(canon);
  if (idx >= 0) return { start: idx, end: idx + canon.length };
  // C-normalized fallback: canonical_text is already C()'d, so a direct
  // substring search on the canonicalized proposal is the normalized match.
  return null;
}

/** Feature-verify the AI-proposed type; re-derive if unjustified. */
export function featureVerifyType(
  original: string,
  slots: ReturnType<typeof extractSlots>,
  proposed: ClaimType | null,
  log: ClaimConstructionLog,
): { type: ClaimType; excluded_reason: ExcludedReason | null } {
  const hasNumber = slots.numbers.length > 0;
  const hasEntity = slots.entities.length > 0;
  const hasComparative = COMPARATIVE.test(original);

  // Excluded categories → NOT_CHECKABLE with excluded_reason (never dropped).
  if (PREDICTION.test(original)) return { type: "factual", excluded_reason: "prediction" };
  if (OPINION.test(original)) return { type: "factual", excluded_reason: "opinion" };
  if (DEFINITION.test(original)) return { type: "factual", excluded_reason: "definition" };
  if (NORMATIVE.test(original) && !hasNumber && !hasEntity && !hasComparative) {
    return { type: "factual", excluded_reason: "normative" };
  }

  let derived: ClaimType;
  if (hasNumber) derived = "numerical";
  else if (hasEntity) derived = "attribution";
  else if (hasComparative) derived = "comparison";
  else derived = "factual";

  if (proposed !== derived) {
    log.type_rederived.push({ anchor: original.slice(0, 48), from: proposed, to: derived });
  }
  return { type: derived, excluded_reason: null };
}

/**
 * Construct a validated Claim from a proposal. Returns null when the
 * proposal fails re-anchoring (discarded + logged, never fabricated).
 */
export function constructClaim(
  proposal: ClaimProposal,
  doc: CanonicalDocument,
  order: number,
  log: ClaimConstructionLog,
): Claim | null {
  const anchor = reAnchor(doc, proposal.original_text);
  if (anchor === null) {
    log.discarded.push({ proposal: proposal.original_text.slice(0, 64), reason: "re_anchor_failed" });
    return null;
  }
  const original = doc.canonical_text.slice(anchor.start, anchor.end);
  const normalized = canonicalize(original);
  const slots = extractSlots(original, registryLookup);
  const { type, excluded_reason } = featureVerifyType(original, slots, proposal.proposed_type, log);
  const checkable = excluded_reason === null;
  const claim: Claim = {
    claim_id: claimId(order),
    document_id: doc.document_id,
    locator: locate(doc, anchor.start, anchor.end),
    original_text: original,
    normalized_text: normalized,
    claim_type: type,
    excluded_reason,
    checkable,
    atomic_parts: [normalized],
    slots: checkable ? slots : emptySlots(),
    source_sentence_hash: textHash(original),
    extraction_meta: { proposal_source: "ai", re_anchored: true, feature_verified: true },
  };
  assertDomain(claim.checkable === (claim.excluded_reason === null), "checkable must equal excluded_reason === null");
  return claim;
}

export function emptySlots() {
  return { numbers: [], entities: [], dates: [], qualifiers: [] };
}

/**
 * Apply the cached (or proposed) atomic-part decomposition: each part
 * must be a substring of original_text; invalid parts discarded; empty result
 * → single part = whole claim. Decomposition never feeds mechanical checks.
 */
export function applyDecomposition(claim: Claim, proposedParts: string[]): Claim {
  const valid = proposedParts.filter((p) => p.length > 0 && claim.original_text.includes(p));
  const parts = valid.length > 0 ? valid : [claim.original_text];
  return { ...claim, atomic_parts: parts };
}

export interface DiscardedClaim {
  proposal: string;
  reason: string;
}

export function constructClaims(
  proposals: ClaimProposal[],
  doc: CanonicalDocument,
): { claims: Claim[]; log: ClaimConstructionLog } {
  const log: ClaimConstructionLog = { discarded: [], type_rederived: [] };
  const claims: Claim[] = [];
  let order = 1;
  for (const p of proposals) {
    const c = constructClaim(p, doc, order, log);
    if (c !== null) {
      claims.push(c);
      order += 1;
    }
  }
  return { claims, log };
}
