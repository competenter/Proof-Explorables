// Scope check: an explicitly fixture-scoped heuristic.
// Referent-registry qualifier comparison with the five frozen outcomes.
// Blast radius: can block support, block numeric-driven contradiction, feed
// partial support — NEVER creates a contradiction.

import type { QualifierSlot, ScopeResult } from "../domain/index.js";

/** Frozen v1 referent registry — extension = data, never core change.
 * ORDER MATTERS: compound/multi-word patterns are tested before their
 * substrings so "good or excellent" maps to the compound class, not rating:excellent. */
export const REFERENT_REGISTRY: { pattern: RegExp; kind: QualifierSlot["kind"]; referent_class: string }[] = [
  // rating classes — compound first
  { pattern: /good or excellent/, kind: "rating", referent_class: "rating:{good,excellent}" },
  { pattern: /positively/, kind: "rating", referent_class: "rating:{good,excellent}" },
  { pattern: /excellent/, kind: "rating", referent_class: "rating:excellent" },
  { pattern: /good/, kind: "rating", referent_class: "rating:good" },
  // population → program-participants
  { pattern: /enrolled patients?/, kind: "population", referent_class: "program-participants" },
  { pattern: /participating clinics?/, kind: "population", referent_class: "program-participants" },
  { pattern: /pilot cohort/, kind: "population", referent_class: "program-participants" },
  { pattern: /enrolled in the program/, kind: "population", referent_class: "program-participants" },
  // population → comparison-county
  { pattern: /comparison count(y|ies)/, kind: "population", referent_class: "comparison-county" },
];

/** Registry lookup: surface qualifier text → referent class (or null). */
export function registryLookup(surface: string): string | null {
  for (const entry of REFERENT_REGISTRY) {
    if (entry.pattern.test(surface)) return entry.referent_class;
  }
  return null;
}

/**
 * Extract qualifiers from a text via the registry.
 * Clause-local: only the window from the preposition to the next clause
 * boundary is tested, so "among enrolled patients" and "in the comparison
 * county" map to their frozen referent classes without cross-talk.
 */
export function extractQualifiersViaRegistry(text: string): QualifierSlot[] {
  const out: QualifierSlot[] = [];
  const push = (raw: string) => {
    const cls = registryLookup(raw);
    if (cls && !out.some((q) => q.referent_class === cls)) {
      const kind = REFERENT_REGISTRY.find((r) => r.pattern.test(raw))?.kind ?? "other";
      out.push({ raw, kind, referent_class: cls });
    }
  };
  // Clause-local prepositional windows: "among …" / "in the …" up to the next
  // clause boundary (comma, period, " However", conjunction, etc.).
  const phraseRe = /\b(?:among|in)\s+(?:the\s+)?[a-z][a-z\s-]{0,48}/gi;
  let m: RegExpExecArray | null;
  while ((m = phraseRe.exec(text)) !== null) {
    const window = m[0]
      .split(/,|\.(?:\s|$)|;|\s+according\s+to\s+|\s+and\s+|\s+however\s+/i)[0]
      ?.trim();
    if (window !== undefined && window.length > 0) push(window);
  }
  // Rating words.
  const ratingRe = /\b(?:good or excellent|excellent|positively|good)\b/gi;
  while ((m = ratingRe.exec(text)) !== null) push(m[0]);
  return out;
}

/** Expand a referent class to its atomic value set (compound ratings split). */
function expand(cls: string): Set<string> {
  if (cls.startsWith("rating:")) {
    return new Set(cls.slice("rating:".length).replace(/[{}]/g, "").split(","));
  }
  return new Set([cls]);
}

/** Set relations on referent classes: every atomic value in sub must appear
 * in the UNION of super's values (compound classes cover their members). */
function classesCover(superSet: Set<string>, subSet: Set<string>): boolean {
  const supValues = new Set<string>();
  for (const s of superSet) for (const v of expand(s)) supValues.add(v);
  for (const sub of subSet) {
    for (const v of expand(sub)) {
      if (!supValues.has(v)) return false;
    }
  }
  return true;
}

/**
 * Scope check: the five frozen outcomes.
 * - full_coverage: span covers the claim's qualifiers
 * - narrower: span strictly inside the claim's
 * - broader: span strictly contains the claim's (as a disjunct)
 * - incompatible: different referent classes, neither contains the other
 * - not_applicable: no qualifiers on either side
 */
export function scopeCheck(
  claimQualifiers: QualifierSlot[],
  spanQualifiers: QualifierSlot[],
): ScopeResult {
  const claimSet = new Set(claimQualifiers.map((q) => q.referent_class));
  const spanSet = new Set(spanQualifiers.map((q) => q.referent_class));
  const claimQuals = [...claimSet];
  const spanQuals = [...spanSet];

  if (claimSet.size === 0 && spanSet.size === 0) {
    return { outcome: "not_applicable", claim_qualifiers: claimQuals, span_qualifiers: spanQuals };
  }
  if (claimSet.size === 0 || spanSet.size === 0) {
    // One-sided qualifiers: cannot adjudicate — treat as not_applicable (under-claim).
    return { outcome: "not_applicable", claim_qualifiers: claimQuals, span_qualifiers: spanQuals };
  }

  const spanCoversClaim = classesCover(spanSet, claimSet);
  const claimCoversSpan = classesCover(claimSet, spanSet);

  if (spanCoversClaim && claimCoversSpan) {
    return { outcome: "full_coverage", claim_qualifiers: claimQuals, span_qualifiers: spanQuals };
  }
  if (spanCoversClaim) {
    // Span's set strictly CONTAINS the claim's (e.g. "good or excellent" vs
    // "excellent") → broader.
    return { outcome: "broader", claim_qualifiers: claimQuals, span_qualifiers: spanQuals };
  }
  if (claimCoversSpan) {
    // Span's set strictly INSIDE the claim's → narrower.
    return { outcome: "narrower", claim_qualifiers: claimQuals, span_qualifiers: spanQuals };
  }
  return { outcome: "incompatible", claim_qualifiers: claimQuals, span_qualifiers: spanQuals };
}
