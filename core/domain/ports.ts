// AI ports + scope results.4 and.

import type {
  Claim,
  EvidenceSpan,
  Relationship,
  Slots,
  VerificationResult,
} from "./entities.js";
import type {
  ClaimType,
  ExcludedReason,
  RelationshipType,
} from "./enums.js";

// ---- Scope check ----

/** The five frozen outcomes of the fixture-scoped scope heuristic. */
export type ScopeOutcome =
  | "full_coverage"
  | "narrower"
  | "broader"
  | "incompatible"
  | "not_applicable";

export interface ScopeResult {
  outcome: ScopeOutcome;
  claim_qualifiers: string[]; // referent classes from the claim
  span_qualifiers: string[]; // referent classes found in the span
}

// ---- AI ports. Core depends on these interfaces, never a provider. ----

/** A candidate claim proposal from the AI. Must re-anchor before entering state. */
export interface ClaimProposal {
  original_text: string; // verbatim quote of the document sentence
  proposed_type: ClaimType | null;
  proposed_excluded_reason: ExcludedReason | null;
}

/** Classification output — enum-constrained, no score fields. */
export interface RelationshipClassification {
  relationship_type: RelationshipType;
  insufficiency_reason?: string;
  /** indexes into claim.atomic_parts the span is judged to entail */
  entailed_parts?: number[];
}

export interface AIClassifier {
  proposeClaims(doc: { canonical_text: string }): Promise<ClaimProposal[]>;
  proposeDecomposition(claim: Claim): Promise<string[]>;
  classifyRelationship(
    claim: Claim,
    span: EvidenceSpan,
    scope: ScopeResult,
  ): Promise<RelationshipClassification>;
}

export interface ExplanationDraft {
  body: string;
}

export interface AIExplainer {
  explain(
    result: VerificationResult,
    relationships: Relationship[],
    spans: EvidenceSpan[],
  ): Promise<ExplanationDraft | null>;
}

/** Entity normalization is data injected into the pure comparator. */
export interface EntityNormalizer {
  normalize(name: string): string;
}

/** Slot bag used by mechanical helpers. */
export type ExtractedSlots = Slots;
