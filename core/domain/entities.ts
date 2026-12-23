// Domain entity interfaces — (authoritative serialization shapes).

import type {
  ClaimType,
  CheckId,
  CheckResult,
  ExcludedReason,
  LocatorFlag,
  LocatorKind,
  MismatchType,
  ProvenanceStatus,
  QuarantineCode,
  ReasoningBasis,
  RelationshipType,
  SourceFormat,
  Verdict,
} from "./enums.js";

export interface Locator {
  page: number | null; // PDF: exact; MD/DOCX/TXT: null
  section: string | null; // heading ordinal path, e.g. "2.1"; PDF/TXT: null
  para_index: number | null; // paragraph ordinal within the document
  char_start: number; // authoritative offset into canonical_text
  char_end: number; // authoritative offset into canonical_text
  kind: LocatorKind;
  flags: LocatorFlag[]; // ["coarse_locator"] when no page/section exists
}

export interface StructureNode {
  level: 1 | 2 | 3;
  ordinal: string; // "2.1", computed at parse time
  title: string;
  char_start: number;
  char_end: number;
  children: StructureNode[];
}

export interface CanonicalDocument {
  document_id: string; // doc_<sha256[:16]>
  role: "audited" | "source";
  source_id: string | null; // set when role === "source" (src_A…)
  display_name: string;
  format: SourceFormat;
  canonical_text: string; // THE string every locator indexes into
  structure: StructureNode[];
  locators_enabled: LocatorKind[];
  content_hash: string; // sha256 of raw file bytes
  parse_meta: {
    parser: string;
    parsed_at: string;
    coarse_fallback: boolean;
    notes: string[];
  };
}

export interface Source {
  source_id: string;
  document: CanonicalDocument;
  title: string;
}

export interface NumberSlot {
  value: number;
  unit: string; // "%" | "$" | "" | …
  raw: string; // exact substring, anchors back into original_text
  role: "magnitude" | "count_of";
  count_noun: string | null;
  direction: "increase" | "decrease" | "none";
}

export interface EntitySlot {
  raw: string;
  normalized: string;
}

export interface DateSlot {
  raw: string;
  iso: string;
  precision: "year" | "month" | "day";
  direction: "by" | "in" | "since" | "none";
}

export interface QualifierSlot {
  raw: string;
  kind: "population" | "rating" | "other";
  referent_class: string;
}

export interface Slots {
  numbers: NumberSlot[];
  entities: EntitySlot[];
  dates: DateSlot[];
  qualifiers: QualifierSlot[];
}

export interface Claim {
  claim_id: string; // cl_0001…
  document_id: string;
  locator: Locator; // into the audited document
  original_text: string; // VERBATIM document sentence
  normalized_text: string; // deterministic cleanup only (never paraphrase)
  claim_type: ClaimType;
  excluded_reason: ExcludedReason | null;
  checkable: boolean; // === (excluded_reason === null)
  atomic_parts: string[];
  slots: Slots;
  source_sentence_hash: string; // "sha256:" + hex(sha256(C(original_text)))
  extraction_meta: { proposal_source: "ai"; re_anchored: true; feature_verified: true };
}

export interface EvidenceSpan {
  evidence_id: string; // ev_0001…
  claim_id: string;
  source_id: string;
  source_title: string; // display copy; not part of identity
  locator: Locator; // into the source's canonical_text
  quote: string; // EXACT bytes: canonical_text.slice(char_start, char_end)
  quote_hash: string; // "sha256:" + hex(sha256(C(quote)))
  provenance_status: ProvenanceStatus;
  provenance_error: { code: QuarantineCode; detail: string } | null;
  retrieval: { method: string; score: number; rank: number }; // audit-only, never displayed
  capture_meta: { captured_at: string; capture_method: "exhaustive_scan" | "ai_proposed" };
  verification_state: Verdict | null; // copied from claim's final verdict at snapshot time
}

export type SlotRef =
  | { kind: "number"; value: number; unit: string }
  | { kind: "entity"; normalized: string }
  | { kind: "date"; iso: string }
  | { kind: "qualifier"; raw: string; referent_class: string };

export interface MechanicalCheckRecord {
  check: CheckId;
  claim_slot: SlotRef;
  evidence_slot: SlotRef | null; // null = check could not extract from span → did not fire
  result: CheckResult;
  detail: string; // e.g. "42% vs 24%"
  decisive: boolean; // true when this record forced the relationship type
}

export interface Relationship {
  relationship_id: string; // rel_0001…
  claim_id: string;
  evidence_id: string; // references a VERIFIED span only
  relationship_type: RelationshipType;
  reasoning_basis: ReasoningBasis;
  mechanical_checks: MechanicalCheckRecord[];
  atomic_support: { parts: number[] } | null; // indexes into claim.atomic_parts
  insufficiency_reason: string | null; // REQUIRED when type === "related_insufficient"
  mismatch_type: MismatchType;
  explanation_ref: string | null; // display-only; set after explanation generation
}

export interface VerificationResult {
  claim_id: string;
  verdict: Verdict;
  conflict_flag: boolean; // support-type + contradicts coexist
  remainder: string[] | null; // unsupported atomic parts (PARTIALLY_SUPPORTED)
  check_records: MechanicalCheckRecord[]; // projected from the relationship set
  relationship_ids: string[];
}

export interface Explanation {
  explanation_id: string; // exp_0001…
  claim_id: string;
  verdict: Verdict; // copied at generation time (display consistency only)
  body: string;
  origin: "template" | "ai";
  template_id: string | null;
  generated_at: string;
}

export interface Ribbon {
  total: number;
  supported: number;
  partially_supported: number;
  contradicted: number;
  insufficient: number;
  unsupported: number;
  not_checkable: number;
}

export interface StageStatus {
  stage: string;
  status: "ok" | "failed" | "skipped";
  note?: string;
}

export interface VerificationRun {
  run_id: string;
  document_ref: { document_id: string; content_hash: string; display_name: string };
  source_refs: { source_id: string; content_hash: string; display_name: string }[];
  config: {
    ai_temperature: 0;
    provider: string;
    bm25: { k1: number; b: number; top_k: number };
  };
  input_hashes: { document: string; sources: string[] };
  stage_status: StageStatus[];
  counts: Ribbon;
  started_at: string;
  finished_at: string;
}

// ---- Fixture expectations (shipped data) ----

export interface ExpectedClaim {
  claim_id: string;
  text_contains: string; // stable anchor text for matching extraction to expectation
  claim_anchor: string; // substring anchor used by the fixture cache
  claim_type: ClaimType | null; // null = excluded (NOT_CHECKABLE)
  excluded_reason: ExcludedReason | null;
  checkable: boolean;
  atomic_parts: string[]; // cached decomposition (harness requirement)
}

export interface ExpectedRelationship {
  claim_id: string;
  claim_anchor: string; // substring of the claim's original_text (cache key)
  source_id: string;
  quote_contains: string; // substring of the span quote (cache key)
  relationship_type: RelationshipType;
  reasoning_basis: ReasoningBasis | null; // null = classifier-stabilized (fixture cache decides)
  mismatch_type: MismatchType;
  insufficiency_reason: string | null;
  atomic_support_parts: number[] | null;
}

export interface ExpectedResult {
  claim_id: string;
  verdict: Verdict;
  mismatch_type: MismatchType;
}

export interface FixtureExpectations {
  fixture_id: string; // bit-stable
  document: { path: string; content_hash: string };
  sources: { source_id: string; path: string; content_hash: string }[];
  expected_claims: ExpectedClaim[];
  expected_relationships: ExpectedRelationship[];
  expected_results: ExpectedResult[];
  expected_ribbon: Ribbon;
  adversarial_case_map: Record<string, string[]>;
  distractor_regression: {
    claim_id: string;
    distractor_span: { source_id: string; quote: string };
    forbidden: { relationship_types: ("supports" | "partially_supports")[] };
    required_on_claim_9: { relationship_type: "supports" };
  };
}
