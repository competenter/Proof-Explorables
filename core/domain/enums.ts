// Frozen closed sets. No other values are legal anywhere.

export const VERDICTS = [
  "SUPPORTED",
  "PARTIALLY_SUPPORTED",
  "CONTRADICTED",
  "INSUFFICIENT",
  "UNSUPPORTED",
  "NOT_CHECKABLE",
] as const;
export type Verdict = (typeof VERDICTS)[number];

export const CLAIM_TYPES = ["factual", "numerical", "attribution", "comparison"] as const;
export type ClaimType = (typeof CLAIM_TYPES)[number];

export const EXCLUDED_REASONS = [
  "prediction",
  "opinion",
  "definition",
  "interpretation",
  "pure_quotation",
  "normative",
] as const;
export type ExcludedReason = (typeof EXCLUDED_REASONS)[number];

export const RELATIONSHIP_TYPES = [
  "supports",
  "partially_supports",
  "contradicts",
  "related_insufficient",
] as const;
export type RelationshipType = (typeof RELATIONSHIP_TYPES)[number];

export const REASONING_BASES = [
  "mechanical_number_check",
  "mechanical_entity_check",
  "mechanical_scope_check", // Stage 2 additive amendment
  "mechanical_date_check",
  "ai_entailment",
  "ai_partial_entailment",
] as const;
export type ReasoningBasis = (typeof REASONING_BASES)[number];

export const MISMATCH_TYPES = [
  "numerical",
  "entity",
  "temporal",
  "scope",
  "negation",
  "conflict",
  "none",
] as const;
export type MismatchType = (typeof MISMATCH_TYPES)[number];

export const CHECK_IDS = [
  "numeric_equality",
  "numeric_threshold",
  "entity_equality",
  "date_flag",
  "scope_check",
] as const;
export type CheckId = (typeof CHECK_IDS)[number];

export const CHECK_RESULTS = ["match", "mismatch", "flag", "not_applicable"] as const;
export type CheckResult = (typeof CHECK_RESULTS)[number];

export const LOCATOR_KINDS = ["paged", "flat", "structured", "coarse"] as const;
export type LocatorKind = (typeof LOCATOR_KINDS)[number];

export const LOCATOR_FLAGS = ["coarse_locator"] as const;
export type LocatorFlag = (typeof LOCATOR_FLAGS)[number];

export const PROVENANCE_STATUSES = ["verified", "quarantined"] as const;
export type ProvenanceStatus = (typeof PROVENANCE_STATUSES)[number];

export const QUARANTINE_CODES = [
  "quote_mismatch",
  "locator_unresolvable",
  "source_missing",
  "parse_drift",
] as const;
export type QuarantineCode = (typeof QUARANTINE_CODES)[number];

export const SOURCE_FORMATS = ["markdown", "txt", "docx", "pdf"] as const;
export type SourceFormat = (typeof SOURCE_FORMATS)[number];

export const INSUFFICIENCY_REASONS_KNOWN = [
  "classifier_failed",
  "correlation, not causation",
  "relevant but scope-incompatible",
] as const;

// ---- Runtime guards (validation boundary helpers) ----

export function isVerdict(x: unknown): x is Verdict {
  return typeof x === "string" && (VERDICTS as readonly string[]).includes(x);
}
export function isRelationshipType(x: unknown): x is RelationshipType {
  return typeof x === "string" && (RELATIONSHIP_TYPES as readonly string[]).includes(x);
}
export function isReasoningBasis(x: unknown): x is ReasoningBasis {
  return typeof x === "string" && (REASONING_BASES as readonly string[]).includes(x);
}
export function isMismatchType(x: unknown): x is MismatchType {
  return typeof x === "string" && (MISMATCH_TYPES as readonly string[]).includes(x);
}
