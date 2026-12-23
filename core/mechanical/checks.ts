// Mechanical verification engine.
// All checks are pure functions of stored slots; they run on slots, never prose.
// Frozen precedence for one (claim, span) pair:
//   entity > scope-incompatibility > numeric > date-flag > classifier
// A mechanical mismatch forces `contradicts`; scope incompatibility forces
// `related_insufficient` and blocks numeric-driven contradiction. Scope can
// NEVER create a contradiction. A mechanical match never forces `supports`.

import type {
  Claim,
  EntitySlot,
  MechanicalCheckRecord,
  NumberSlot,
  SlotRef,
} from "../domain/index.js";
import type { ScopeResult } from "../domain/ports.js";
import type { EntityNormalizer } from "../domain/ports.js";
import { extractSlots, extractEntities } from "./extract.js";
import { registryLookup } from "./scope.js";

/** Span-side slot extraction uses the same frozen extractors (one path only). */
export function spanSlots(quote: string): ReturnType<typeof extractSlots> {
  return extractSlots(quote, registryLookup);
}

/** Unit class for numeric comparability: percent ≡ ratio before compare. */
export function unitClass(unit: string): "percent" | "currency" | "plain" {
  if (unit === "%") return "percent";
  if (unit === "$") return "currency";
  return "plain";
}

/** Percent values normalize to ratio space for comparison (42% ≡ 0.42). */
function compareValue(slot: NumberSlot): number {
  return unitClass(slot.unit) === "percent" ? slot.value / 100 : slot.value;
}

/**
 * Numeric check: claim magnitude slots vs span magnitude slots.
 * Direction-normalized ("reduced by 42%" ≡ −42%), unit-class compatible,
 * tolerance = exact for v1. Claim 8 uses numeric_threshold (87 > 80).
 */
export function numericCheck(
  claim: Claim,
  spanText: string,
): { records: MechanicalCheckRecord[]; forcedContradicts: boolean } {
  // Threshold semantics ("Over 80%") live in numeric_threshold; exclude the
  // threshold-domain number from equality comparison.
  const isThresholdClaim = /\b(?:over|more than|at least|above|exceeding)\s+\d/i.test(claim.original_text);
  const spanNums = spanSlots(spanText).numbers.filter(
    (n) => n.role === "magnitude" && !(isThresholdClaim && n.unit === "%"),
  );
  const claimNums = claim.slots.numbers.filter((n) => n.role === "magnitude");
  const records: MechanicalCheckRecord[] = [];
  let forcedContradicts = false;

  for (const cn of claimNums) {
    if (isThresholdClaim) continue; // threshold handled by numeric_threshold
    // Compare only same unit class AND same direction class (direction normalization).
    const comparable = spanNums.filter(
      (sn) =>
        unitClass(sn.unit) === unitClass(cn.unit) &&
        directionClass(sn) === directionClass(cn),
    );
    const exact = comparable.find((sn) => compareValue(sn) === compareValue(cn));
    const claimRef: SlotRef = { kind: "number", value: cn.value, unit: cn.unit };
    if (exact) {
      records.push({
        check: "numeric_equality",
        claim_slot: claimRef,
        evidence_slot: { kind: "number", value: exact.value, unit: exact.unit },
        result: "match",
        detail: `${cn.raw} === ${exact.raw}`,
        decisive: false,
      });
      continue;
    }
    if (comparable.length > 0) {
      const other = comparable[0]!;
      records.push({
        check: "numeric_equality",
        claim_slot: claimRef,
        evidence_slot: { kind: "number", value: other.value, unit: other.unit },
        result: "mismatch",
        detail: `${cn.raw} vs ${other.raw}`,
        decisive: true,
      });
      forcedContradicts = true;
      continue;
    }
    // No comparable span slot → check did not fire (: visible absence).
    records.push({
      check: "numeric_equality",
      claim_slot: claimRef,
      evidence_slot: null,
      result: "not_applicable",
      detail: `no comparable ${unitClass(cn.unit)} number in span`,
      decisive: false,
    });
  }
  return { records, forcedContradicts };
}

/**
 * Person-name heuristic: 2+ capitalized words, none an org/heading word.
 * Org list is fixture-scoped data (extension = data, never core change),
 * aligned with the referent-registry approach.
 */
const ORG_WORDS =
  /\b(?:Program|Initiative|Telehealth|Health|Clinic|Survey|Ledger|Notes|Report|Pilot|Cohort|County|States?|Summary|Method|Results|Totals|Coverage|Excerpt|Compilation|Care|Design|Components|Scope|Executive|Annual|Press|Response|Recording|Enrollment|Participant|Rural|Mobile|Community|Northern|Neighboring)\b/;
export function isPersonSlot(e: EntitySlot): boolean {
  const words = e.raw.split(/\s+/);
  if (words.length < 2 || words.length > 3) return false;
  return words.every((w) => !ORG_WORDS.test(w));
}

/** Person-class presence in text: honorific pattern or a person-shaped name. */
export function personClassPresent(text: string): boolean {
  if (/\b(?:Dr|Mr|Mrs|Ms|Prof)\.?\s+[A-Z]/.test(text)) return true;
  return extractEntities(text).some((e) => isPersonSlot(e));
}

function directionClass(n: NumberSlot): "increase" | "decrease" | "none" {
  if (n.direction === "increase") return "increase";
  if (n.direction === "decrease") return "decrease";
  return "none";
}

/**
 * Threshold check (numeric_threshold) — Claim 8: claim asserts "Over 80%";
 * span's percent magnitude (87%) is compared against the THRESHOLD (80), not
 * against the claim's own number. 87 > 80 → match. Non-decisive: it adjudicates
 * entailment direction for the classifier, never forces contradicts.
 */
export function numericThresholdCheck(
  claim: Claim,
  spanText: string,
): { records: MechanicalCheckRecord[]; satisfied: boolean | null } {
  const thresholdRe = /\b(?:over|more than|at least|above|exceeding)\s+(\d[\d,]*(?:\.\d+)?)\s?%/i;
  const tm = thresholdRe.exec(claim.original_text);
  if (!tm) return { records: [], satisfied: null };
  const threshold = Number((tm[1] ?? "").replaceAll(",", ""));
  const spanNums = spanSlots(spanText).numbers.filter((n) => n.role === "magnitude" && unitClass(n.unit) === "percent");
  const records: MechanicalCheckRecord[] = [];
  let satisfied: boolean | null = null;
  const claimRef: SlotRef = { kind: "number", value: threshold, unit: "%" };
  if (spanNums.length === 0) {
    records.push({
      check: "numeric_threshold",
      claim_slot: claimRef,
      evidence_slot: null,
      result: "not_applicable",
      detail: `no %-class number in span to test > ${threshold}%`,
      decisive: false,
    });
    return { records, satisfied: null };
  }
  for (const sn of spanNums) {
    const ok = sn.value > threshold;
    records.push({
      check: "numeric_threshold",
      claim_slot: claimRef,
      evidence_slot: { kind: "number", value: sn.value, unit: "%" },
      result: ok ? "match" : "mismatch",
      detail: `${sn.raw} > ${threshold}% → ${ok ? "match" : "mismatch"}`,
      decisive: false,
    });
    if (satisfied === null || ok) satisfied = ok;
  }
  return { records, satisfied };
}

/**
 * Entity check: named entities AND count_of quantities are entity-domain.
 * "twelve counties" vs "nine counties" → mismatch → decisive (Claim 5).
 * "Elena Vasquez" vs "Marcus Webb" → mismatch → decisive (Claim 6).
 */
export function entityCheck(
  claim: Claim,
  spanText: string,
  normalizer: EntityNormalizer,
): { records: MechanicalCheckRecord[]; forcedContradicts: boolean } {
  const spanSlotsAll = spanSlots(spanText);
  const records: MechanicalCheckRecord[] = [];
  let forcedContradicts = false;

  // Named entities: mismatch is decisive only for PERSONS (the fixture's
  // frozen Vasquez/Webb domain,) — an org-name mismatch is not a person
  // contradiction. A person claim needs the span to mention a DIFFERENT person
  // to fire ("Elena Vasquez" vs "Marcus Webb" → decisive).
  for (const ce of claim.slots.entities.filter(isPersonSlot)) {
    const claimNorm = normalizer.normalize(ce.raw);
    const spanPersons = spanSlotsAll.entities.filter((se) => isPersonSlot(se));
    const spanNorms = spanPersons.map((se) => normalizer.normalize(se.raw));
    const match = spanNorms.some((n) => n.includes(claimNorm) || claimNorm.includes(n));
    const claimRef: SlotRef = { kind: "entity", normalized: claimNorm };
    if (match) {
      records.push({
        check: "entity_equality",
        claim_slot: claimRef,
        evidence_slot: { kind: "entity", normalized: claimNorm },
        result: "match",
        detail: `${ce.raw} present in span`,
        decisive: false,
      });
      continue;
    }
    if (spanNorms.length > 0) {
      const other = spanNorms[0]!;
      records.push({
        check: "entity_equality",
        claim_slot: claimRef,
        evidence_slot: { kind: "entity", normalized: other },
        result: "mismatch",
        detail: `${ce.raw} vs ${spanPersons[0]?.raw ?? other}`,
        decisive: true,
      });
      forcedContradicts = true;
    } else {
      records.push({
        check: "entity_equality",
        claim_slot: claimRef,
        evidence_slot: null,
        result: "not_applicable",
        detail: "no person mentioned in span",
        decisive: false,
      });
    }
  }

  // count_of quantities ("twelve counties") — entity domain.
  for (const cn of claim.slots.numbers.filter((n) => n.role === "count_of")) {
    const comparable = spanSlotsAll.numbers.filter(
      (sn) =>
        sn.role === "count_of" &&
        (sn.count_noun ?? "").toLowerCase().replace(/s$/, "") ===
          (cn.count_noun ?? "").toLowerCase().replace(/s$/, ""),
    );
    const claimRef: SlotRef = { kind: "entity", normalized: `${cn.value} ${cn.count_noun ?? ""}`.trim() };
    if (comparable.length === 0) {
      records.push({
        check: "entity_equality",
        claim_slot: claimRef,
        evidence_slot: null,
        result: "not_applicable",
        detail: `no count_of ${(cn.count_noun ?? "")} in span`,
        decisive: false,
      });
      continue;
    }
    const match = comparable.find((sn) => sn.value === cn.value);
    if (match) {
      records.push({
        check: "entity_equality",
        claim_slot: claimRef,
        evidence_slot: { kind: "entity", normalized: `${match.value} ${match.count_noun ?? ""}`.trim() },
        result: "match",
        detail: `${cn.raw} === ${match.raw}`,
        decisive: false,
      });
    } else {
      const other = comparable[0]!;
      records.push({
        check: "entity_equality",
        claim_slot: claimRef,
        evidence_slot: { kind: "entity", normalized: `${other.value} ${other.count_noun ?? ""}`.trim() },
        result: "mismatch",
        detail: `${cn.raw} vs ${other.raw}`,
        decisive: true,
      });
      forcedContradicts = true;
    }
  }

  return { records, forcedContradicts };
}

/**
 * Date check: FLAG ONLY — results ∈ {match, flag, not_applicable};
 * never `mismatch`, never decisive.
 */
export function dateCheck(claim: Claim, spanText: string): MechanicalCheckRecord[] {
  const spanDates = spanSlots(spanText).dates;
  const records: MechanicalCheckRecord[] = [];
  for (const cd of claim.slots.dates) {
    const claimRef: SlotRef = { kind: "date", iso: cd.iso };
    if (spanDates.length === 0) {
      records.push({
        check: "date_flag",
        claim_slot: claimRef,
        evidence_slot: null,
        result: "not_applicable",
        detail: `no date in span for ${cd.raw}`,
        decisive: false,
      });
      continue;
    }
    const same = spanDates.some((sd) => sd.iso === cd.iso);
    records.push({
      check: "date_flag",
      claim_slot: claimRef,
      evidence_slot: { kind: "date", iso: spanDates[0]!.iso },
      result: same ? "match" : "flag",
      detail: same ? `${cd.iso} present in span` : `span dated ${spanDates.map((d) => d.iso).join(",")} vs claim ${cd.iso}`,
      decisive: false,
    });
  }
  return records;
}

/** Scope check record — computed here for check-record wiring. */
export function scopeRecord(claim: Claim, spanText: string, scope: ScopeResult): MechanicalCheckRecord {
  const claimRef: SlotRef | null =
    claim.slots.qualifiers[0] != null
      ? { kind: "qualifier", raw: claim.slots.qualifiers[0].raw, referent_class: claim.slots.qualifiers[0].referent_class }
      : null;
  return {
    check: "scope_check",
    claim_slot: claimRef ?? { kind: "qualifier", raw: "(none)", referent_class: "(none)" },
    evidence_slot:
      claimRef != null
        ? { kind: "qualifier", raw: spanText.slice(0, 48), referent_class: scope.span_qualifiers.join("|") || "(none)" }
        : null,
    result:
      scope.outcome === "incompatible" ? "mismatch"
        : scope.outcome === "full_coverage" ? "match"
        : scope.outcome === "not_applicable" ? "not_applicable"
        : "flag", // narrower/broader → visible chip, feeds partial support
    detail: `scope: ${scope.outcome} (claim [${scope.claim_qualifiers.join(", ")}] vs span [${scope.span_qualifiers.join(", ")}])`,
    decisive: false, // scope never forces contradicts; construction reads ScopeResult directly
  };
}

/**
 * Topicality (relevance signal,): token-overlap ratio between claim and
 * span. Used by the relevance gate — a candidate that shares too little
 * vocabulary is not "about" the claim. Deterministic; not a confidence score.
 */
export function topicality(claimText: string, spanText: string): number {
  const stop = new Set(["the", "a", "an", "of", "in", "by", "to", "and", "or", "is", "was", "were", "for", "on", "at", "with", "as", "its", "their", "this", "that", "from", "than", "across", "among"]);
  const tokens = (t: string) =>
    t
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s%]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !stop.has(w));
  const claimTokens = new Set(tokens(claimText));
  if (claimTokens.size === 0) return 0;
  const spanTokens = new Set(tokens(spanText));
  let overlap = 0;
  for (const t of claimTokens) if (spanTokens.has(t)) overlap++;
  return overlap / claimTokens.size;
}

/**
 * Check a negation cue in the span for a claim about change/fall/rise.
 * The negation must concern the claim's METRIC, not merely its geography:
 * "program costs grew by 12% in the comparison county" is NOT contradicted by
 * "ER utilization was flat" in the same county (cross-metric
 * negation manufactured a false CONTRADICTED). Requires ≥1 shared non-stop
 * token (length ≥3) between claim and span beyond the scope words themselves
 * ("comparison county" is the scope, not the metric). Claim 9 ("reduced ER
 * utilization…" vs "ER utilization … flat") still shares "utilization".
 */
export function negationRecord(claim: Claim, spanText: string): MechanicalCheckRecord | null {
  // Claim 9-style: claim asserts change in the SAME referent; span says "flat".
  const flatRe = /\b(?:flat|unchanged|no change|stable)\b/i;
  if (!flatRe.test(spanText)) return null;
  const changeRe = /\b(?:reduced|fell|dropped|declined|increased|grew|rose)\b/i;
  if (!changeRe.test(claim.original_text)) return null;
  // Scope-adjudicability: the flat cue must concern the claim's referent.
  // "Comparison county" flatness vs a claim about "enrolled patients" is not
  // a negation of the claim (precedence).
  const claimCounty = /comparison count/i.test(claim.original_text);
  const spanCounty = /comparison count/i.test(spanText);
  if (claimCounty !== spanCounty) return null;
  // Metric binding: beyond the scope words, claim and span must
  // share at least one CONTENT token, else the "flat" cue concerns a different
  // quantity and must never manufacture a contradiction. Stop words ("the",
  // "was", …) are excluded — they are shared by virtually every sentence pair.
  const scopeWords = new Set(["comparison", "county", "counties"]);
  const stop = new Set([
    "the", "a", "an", "of", "in", "by", "to", "and", "or", "is", "was", "were",
    "for", "on", "at", "with", "as", "its", "their", "this", "that", "from",
    "than", "across", "among", "however", "according", "over", "year",
  ]);
  const tokenize = (t: string) =>
    new Set(
      t
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !scopeWords.has(w) && !stop.has(w)),
    );
  const claimTokens = tokenize(claim.original_text);
  let metricShared = false;
  for (const w of tokenize(spanText)) {
    if (claimTokens.has(w)) {
      metricShared = true;
      break;
    }
  }
  if (!metricShared) return null;
  return {
    check: "scope_check", // negation rides the scope/referent domain in v1
    claim_slot: { kind: "qualifier", raw: "trend", referent_class: "trend-change" },
    evidence_slot: { kind: "qualifier", raw: "flat", referent_class: "trend-flat" },
    result: "mismatch",
    detail: "span states the trend was flat where the claim asserts a change",
    decisive: true,
  };
}

export interface GateBundle {
  records: MechanicalCheckRecord[];
  entityMismatch: boolean;
  numericMismatch: boolean;
  numericFired: boolean; // at least one decisive-or-match numeric record
  thresholdSatisfied: boolean | null;
  scope: ScopeResult;
  negationMismatch: boolean;
}

/**
 * Run every mechanical check for one (claim, span) pair. Pure. Returns records
 * + boolean flags; construction applies the frozen precedence.
 */
export function runMechanicalChecks(
  claim: Claim,
  spanText: string,
  scope: ScopeResult,
  normalizer: EntityNormalizer,
): GateBundle {
  const entity = entityCheck(claim, spanText, normalizer);
  const numeric = numericCheck(claim, spanText);
  const threshold = numericThresholdCheck(claim, spanText);
  const dates = dateCheck(claim, spanText);
  const negation = negationRecord(claim, spanText);
  const scopeRec = scopeRecord(claim, spanText, scope);

  const records: MechanicalCheckRecord[] = [
    ...entity.records,
    ...numeric.records,
    ...threshold.records,
    ...dates,
    ...(negation ? [negation] : []),
    scopeRec,
  ];

  return {
    records,
    entityMismatch: entity.forcedContradicts,
    numericMismatch: numeric.forcedContradicts,
    numericFired: numeric.records.some((r) => r.result === "match" || r.result === "mismatch"),
    thresholdSatisfied: threshold.satisfied,
    scope,
    negationMismatch: negation !== null,
  };
}
