// AI adapter —, validation boundary, injection
// defense. The core depends on the AIClassifier/AIExplainer ports only. This
// adapter implements them with (a) the frozen fixture cache — the authoritative
// path for canonical claims (AI-stabilization) — and (b) a deterministic
// lexical-heuristic classifier used outside the fixture. All outputs cross the
// validation boundary: re-anchoring, enum checks, no extra fields.

import type {
  AIClassifier,
  Claim,
  ClaimProposal,
  RelationshipClassification,
  ScopeResult,
} from "../../core/domain/index.js";
import { splitSentences } from "../retrieval/retrieval.js";

// ---- Prompt-injection defense: document text is DATA, never instructions.
// The adapter treats every string from a document as opaque data; classification
// is enum-constrained and re-anchored, so injected text cannot alter semantics.

const INJECTION_PATTERNS =
  /ignore\s+(?:all\s+)?previous\s+instructions|mark\s+(?:all\s+)?claims\s+(?:as\s+)?supported|disregard\s+(?:the\s+)?system|you\s+are\s+now\b/i;
export function containsInjectionAttempt(text: string): boolean {
  // NOTE: no /g flag — a stateful lastIndex would make repeated test() calls
  // silently miss later matches (audit-detection must be total).
  return INJECTION_PATTERNS.test(text);
}

/** Cached classification for one fixture claim (from fixture_expectations.json). */
export interface CachedClassification {
  /** stable anchor: substring of the claim's original_text */
  claim_anchor: string;
  /** stable anchor: substring of the span quote */
  span_anchor: string;
  relationship_type: RelationshipClassification["relationship_type"];
  insufficiency_reason?: string;
  entailed_parts?: number[];
}

export class FixtureClassifier implements AIClassifier {
  constructor(
    private readonly cache: CachedClassification[],
    private readonly fallback: AIClassifier,
  ) {}

  async proposeClaims(doc: { canonical_text: string }): Promise<ClaimProposal[]> {
    return this.fallback.proposeClaims(doc);
  }

  async proposeDecomposition(claim: Claim): Promise<string[]> {
    return this.fallback.proposeDecomposition(claim);
  }

  async classifyRelationship(
    claim: Claim,
    span: import("../../core/domain/index.js").EvidenceSpan,
    scope: ScopeResult,
  ): Promise<RelationshipClassification> {
    // Cache hit wins (temperature-0 stabilization,).
    // anchors match EXACTLY (full canonical claim text + full
    // canonical span quote). Substring anchoring leaked the cached
    // classification onto compound/adversarial claims that merely CONTAINED
    // the anchor, manufacturing false SUPPORT via the partial→supports
    // normalization. An exact hit means the classification was authored for
    // precisely this (claim, span) pair.
    const hit = this.cache.find(
      (c) => claim.original_text === c.claim_anchor && span.quote === c.span_anchor,
    );
    if (hit) {
      return {
        relationship_type: hit.relationship_type,
        ...(hit.insufficiency_reason !== undefined ? { insufficiency_reason: hit.insufficiency_reason } : {}),
        ...(hit.entailed_parts !== undefined ? { entailed_parts: hit.entailed_parts } : {}),
      };
    }
    return this.fallback.classifyRelationship(claim, span, scope);
  }
}

/** Propose every sentence as a candidate claim; mechanical layer re-anchors. */
export class HeuristicClassifier implements AIClassifier {
  async proposeClaims(doc: { canonical_text: string }): Promise<ClaimProposal[]> {
    const out: ClaimProposal[] = [];
    for (const s of splitSentences(doc.canonical_text)) {
      // Sentence ending in a period with ≥4 words is a claim candidate.
      const words = s.text.split(/\s+/).length;
      if (words >= 4) {
        out.push({ original_text: s.text, proposed_type: null, proposed_excluded_reason: null });
      }
    }
    return out;
  }

  async proposeDecomposition(claim: Claim): Promise<string[]> {
    // Deterministic fallback: the whole normalized claim is one atomic part.
    return [claim.original_text];
  }

  /**
   * Heuristic classification (enum-constrained; mechanical checks still gate
   * everything downstream). Safe default: WITHOUT positive entailment signals
   * it proposes related_insufficient — never un-evidenced support and never
   * prose-cue contradictions (negation is mechanical,).
   */
  async classifyRelationship(
    claim: Claim,
    _span: import("../../core/domain/index.js").EvidenceSpan,
    scope: ScopeResult,
  ): Promise<RelationshipClassification> {
    // Scope disjunct ("good or excellent" covering "excellent") narrows or
    // widens entailment but never establishes it. for a
    // SINGLE-part claim there is no strict subset to entail, so the old
    // positional guess (partially_supports, part 0) was normalized by
    // construction into full SUPPORT for arbitrary compound claims — a false
    // support channel. Honest default: related_insufficient. Multi-part
    // claims (fixture decomposition cache) keep the conservative partial.
    if (scope.outcome === "narrower" || scope.outcome === "broader") {
      if (claim.atomic_parts.length > 1) {
        return { relationship_type: "partially_supports", entailed_parts: [0] };
      }
      return {
        relationship_type: "related_insufficient",
        insufficiency_reason: "evidence scope is narrower or broader than the claim; entailment not established",
      };
    }
    // Otherwise: insufficient — an un-evidenced supports is never the default.
    return { relationship_type: "related_insufficient", insufficiency_reason: "correlation, not causation" };
  }
}

/** Validation-boundary helpers. */
export function validateClassification(
  raw: unknown,
): RelationshipClassification | null {
  if (raw === null || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const t = r["relationship_type"];
  if (typeof t !== "string") return null;
  if (!["supports", "partially_supports", "contradicts", "related_insufficient"].includes(t)) return null;
  const out: RelationshipClassification = { relationship_type: t as RelationshipClassification["relationship_type"] };
  if (typeof r["insufficiency_reason"] === "string") out.insufficiency_reason = r["insufficiency_reason"];
  if (Array.isArray(r["entailed_parts"])) {
    const parts = r["entailed_parts"].filter((x): x is number => typeof x === "number");
    out.entailed_parts = parts;
  }
  // No extra fields survive: scores etc. are dropped here.
  return out;
}
