// Presentation helpers — pure functions over the pipeline's structured output.
// No verdict logic, no fixture values: every label/value here is derived from
// the real verification data. Unit-tested in tests/ui-present.test.ts.

import type {
  Claim,
  CanonicalDocument,
  CheckId,
  CheckResult,
  ExcludedReason,
  ClaimType,
  EvidenceSpan,
  Locator,
  MechanicalCheckRecord,
  ReasoningBasis,
  Relationship,
  RelationshipType,
  Source,
  StructureNode,
  VerificationResult,
  Verdict,
} from "../core/domain/index.js";

// ---- Verdict vocabulary (labels only; enums unchanged) ------------------------

export const VERDICT_LABEL: Record<Verdict, string> = {
  SUPPORTED: "Supported",
  PARTIALLY_SUPPORTED: "Partially supported",
  CONTRADICTED: "Contradicted",
  INSUFFICIENT: "Insufficient evidence",
  UNSUPPORTED: "Unsupported",
  NOT_CHECKABLE: "Not checkable",
};

/** Verdict class hook for CSS: `.v-supported`, … */
export const VERDICT_CLASS: Record<Verdict, string> = {
  SUPPORTED: "v-supported",
  PARTIALLY_SUPPORTED: "v-partial",
  CONTRADICTED: "v-contradicted",
  INSUFFICIENT: "v-insufficient",
  UNSUPPORTED: "v-unsupported",
  NOT_CHECKABLE: "v-notcheckable",
};

/** frozen grouping: worst first. */
export const VERDICT_GROUP_ORDER: Verdict[] = [
  "CONTRADICTED",
  "UNSUPPORTED",
  "INSUFFICIENT",
  "PARTIALLY_SUPPORTED",
  "SUPPORTED",
  "NOT_CHECKABLE",
];

/** The claims a reviewer should look at first (, Level 1). */
export const ATTENTION_VERDICTS: Verdict[] = ["CONTRADICTED", "UNSUPPORTED"];
export const isAttention = (v: Verdict): boolean => ATTENTION_VERDICTS.includes(v);

export function claimVerdict(claim: Claim, results: VerificationResult[]): Verdict {
  if (!claim.checkable) return "NOT_CHECKABLE";
  return results.find((r) => r.claim_id === claim.claim_id)?.verdict ?? "UNSUPPORTED";
}

export interface ClaimGroup {
  verdict: Verdict;
  label: string;
  claims: Claim[];
}

/** Group claims worst-first; groups with zero members are omitted. */
export function groupClaims(claims: Claim[], results: VerificationResult[]): ClaimGroup[] {
  const byVerdict = new Map<Verdict, Claim[]>();
  for (const c of claims) {
    const v = claimVerdict(c, results);
    const list = byVerdict.get(v) ?? [];
    list.push(c);
    byVerdict.set(v, list);
  }
  return VERDICT_GROUP_ORDER.filter((v) => (byVerdict.get(v)?.length ?? 0) > 0).map((v) => ({
    verdict: v,
    label: VERDICT_LABEL[v],
    claims: byVerdict.get(v) ?? [],
  }));
}

/** The review queue: worst verdict first, document order within a verdict. */
export function reviewOrder(claims: Claim[], results: VerificationResult[]): Claim[] {
  return groupClaims(claims, results).flatMap((g) => g.claims);
}

/** Next/previous claim in a queue, wrapping at both ends. */
export function stepClaim(queue: Claim[], currentId: string | null, delta: 1 | -1): string | null {
  if (queue.length === 0) return null;
  const at = queue.findIndex((c) => c.claim_id === currentId);
  if (at === -1) return queue[0]!.claim_id;
  return queue[(at + delta + queue.length) % queue.length]!.claim_id;
}

/** Default selection: the first attention-worthy claim (worst-first order). */
export function defaultSelection(claims: Claim[], results: VerificationResult[]): string | null {
  const ranked = claims
    .filter((c) => c.checkable)
    .sort((a, b) => verdictRank(claimVerdict(a, results)) - verdictRank(claimVerdict(b, results)));
  return ranked[0]?.claim_id ?? claims[0]?.claim_id ?? null;
}

function verdictRank(v: Verdict): number {
  return VERDICT_GROUP_ORDER.indexOf(v);
}

export function keptSelection(claims: Claim[], claimId: string | null): string | null {
  return claimId !== null && claims.some((c) => c.claim_id === claimId) ? claimId : null;
}

/**
 *: honest empty-evidence statement for an UNSUPPORTED claim. Uses the
 * frozen template explanation verbatim when one exists; the fallback sentence
 * is our own and is identified as such by callers. Exported so the evidence
 * area and the explanation area render the same body once — never twice.
 */
export const UNSUPPORTED_FALLBACK =
  "No relevant evidence found in the provided corpus. This claim is not verified.";

export function emptyEvidenceBody(explanation: { body?: string } | null): string {
  const body = explanation?.body?.trim();
  return body ? body : UNSUPPORTED_FALLBACK;
}

// ---- Vocabulary for human labels ---------------------------------------------

const CLAIM_TYPE_LABEL: Record<ClaimType, string> = {
  factual: "Factual",
  numerical: "Numerical",
  attribution: "Attribution",
  comparison: "Comparison",
};

const EXCLUDED_LABEL: Record<ExcludedReason, string> = {
  prediction: "prediction",
  opinion: "opinion",
  definition: "definition",
  interpretation: "interpretation",
  pure_quotation: "quotation of another source",
  normative: "value statement",
};

const RELATIONSHIP_LABEL: Record<RelationshipType, string> = {
  supports: "Supports",
  partially_supports: "Partially supports",
  contradicts: "Contradicts",
  related_insufficient: "Related — insufficient",
};

const NO_MODEL = "Hand-written judgement or fallback rule (no model)";

const BASIS_LABEL: Record<ReasoningBasis, string> = {
  mechanical_number_check: "Mechanical number check",
  mechanical_entity_check: "Mechanical entity check",
  mechanical_scope_check: "Mechanical scope check",
  mechanical_date_check: "Mechanical date flag",
  // The enum says "ai", but no model runs: these come from hand-written judgements or a fixed rule.
  ai_entailment: NO_MODEL,
  ai_partial_entailment: NO_MODEL,
};

const CHECK_LABEL: Record<CheckId, string> = {
  numeric_equality: "Number equality",
  numeric_threshold: "Number threshold",
  entity_equality: "Entity equality",
  date_flag: "Date flag",
  scope_check: "Scope compatibility",
};

const MISMATCH_LABEL: Record<string, string> = {
  numerical: "Numerical mismatch",
  entity: "Entity mismatch",
  temporal: "Temporal flag",
  scope: "Scope mismatch",
  negation: "Stated the opposite",
  conflict: "Conflicting sources",
  none: "",
};

const CHECK_RESULT_SYMBOL: Record<CheckResult, string> = {
  match: "✓",
  mismatch: "✗",
  flag: "△",
  not_applicable: "·",
};

export const humanType = (t: ClaimType): string => CLAIM_TYPE_LABEL[t] ?? t;
export const humanExcluded = (r: ExcludedReason): string => EXCLUDED_LABEL[r] ?? r;
export const humanRelationship = (t: RelationshipType): string => RELATIONSHIP_LABEL[t] ?? t;
export const humanBasis = (b: ReasoningBasis): string => BASIS_LABEL[b] ?? b;
export const humanCheck = (c: CheckId): string => CHECK_LABEL[c] ?? c;
export const humanMismatch = (m: string): string => MISMATCH_LABEL[m] ?? m;
export const checkSymbol = (r: CheckResult): string => CHECK_RESULT_SYMBOL[r] ?? "·";
export const isMechanical = (b: ReasoningBasis): boolean => b.startsWith("mechanical_");

/**
 * How a relationship was decided, in words. A negation contradiction rides the
 * pipeline's entity-check basis (the frozen enum has no negation value), but the
 * mechanically set mismatch type says what actually fired — prefer that.
 */
export function relationshipBasisLabel(rel: Relationship): string {
  if (!isMechanical(rel.reasoning_basis)) return NO_MODEL;
  return rel.mismatch_type === "negation" ? "Mechanical negation check" : humanBasis(rel.reasoning_basis);
}

// ---- Locations ------------------------------------------------------------------

/** Honest locator breadcrumb: p.N / / ¶N only where the parse justifies it. */
export function breadcrumb(loc: Locator): string {
  const parts: string[] = [];
  if (loc.page !== null) parts.push(`p.${loc.page}`);
  if (loc.section !== null) parts.push(`§${loc.section}`);
  if (loc.para_index !== null) parts.push(`¶${loc.para_index + 1}`);
  return parts.length > 0 ? parts.join(" · ") : "¶?";
}

/** Title of the structure node with this computed ordinal ("1.2.1" → "Emergency Care"). */
export function sectionTitle(doc: CanonicalDocument | undefined, ordinal: string | null): string | null {
  if (doc === undefined || ordinal === null) return null;
  const walk = (nodes: StructureNode[]): string | null => {
    for (const n of nodes) {
      if (n.ordinal === ordinal) return n.title;
      const hit = walk(n.children);
      if (hit !== null) return hit;
    }
    return null;
  };
  return walk(doc.structure);
}

/**
 * Where a span or claim sits, in the document's own words: its section title
 * (computed ordinals like ".1" never match the headings a human reads),
 * with the page when the parse knows one. Falls back to the honest breadcrumb.
 */
export function locationLabel(loc: Locator, doc?: CanonicalDocument): string {
  const title = sectionTitle(doc, loc.section);
  if (title === null) return breadcrumb(loc);
  return loc.page !== null ? `p.${loc.page} · ${title}` : title;
}

/** Authoritative position: the character range the quote occupies in canonical text. */
export const charRange = (loc: Locator): string => `chars ${loc.char_start}–${loc.char_end}`;

/** A source's file name, and its own title when the parse found one that differs. */
export function sourceNames(source: Source | undefined, fallback: string): { file: string; title: string | null } {
  if (source === undefined) return { file: fallback, title: null };
  const file = source.document.display_name;
  const title = source.document.structure[0]?.title ?? null;
  return { file, title: title !== null && title !== file ? title : null };
}

/**
 * render-time re-verification: the displayed quote must be byte-identical to
 * the source text at its recorded offsets. A quarantined span, a missing source,
 * or any mismatch is unverifiable and must never render as evidence.
 */
export function isVerbatim(span: EvidenceSpan, source: Source | undefined): boolean {
  if (span.provenance_status !== "verified" || source === undefined) return false;
  const { char_start, char_end } = span.locator;
  return source.document.canonical_text.slice(char_start, char_end) === span.quote;
}

/**
 * Format a SlotRef value for display. Numbers: value + unit with tabular
 * figures handled in CSS. Entities/qualifiers/dates: their stored value.
 */
export function slotValue(slot: { kind: string; value?: number; unit?: string; normalized?: string; iso?: string; raw?: string }): string {
  if (slot.kind === "number") return `${slot.value}${slot.unit ?? ""}`;
  if (slot.kind === "entity") return slot.normalized ?? "";
  if (slot.kind === "date") return slot.iso ?? "";
  return slot.raw ?? "";
}

// ---- The 42% ↔ 24% comparison (data-derived, never hardcoded) -----------------

export interface KeyComparison {
  kind: "number" | "entity";
  claimed: string;
  claimedCapitalized: boolean;
  reported: string;
  detail: string;
  decisive: boolean;
  verdictLabel: string;
  checkLabel: string;
  basisLabel: string;
}

/**
 * The decisive side-by-side comparison for a contradicting claim, taken from
 * the projected mechanical check records. Returns null when no decisive
 * numeric/entity mismatch exists (negation, conflict-only, etc.).
 */
export function keyComparison(claim: Claim, result: VerificationResult | undefined): KeyComparison | null {
  if (!result || result.verdict !== "CONTRADICTED") return null;
  const decisive = (cb: (r: MechanicalCheckRecord) => boolean) => {
    return (
      result.check_records.find((r) => r.decisive && cb(r)) ??
      result.check_records.find((r) => cb(r)) ??
      null
    );
  };
  const num = decisive(
    (r) => r.result === "mismatch" && r.claim_slot.kind === "number" && r.evidence_slot?.kind === "number",
  );
  if (num !== null && num.claim_slot.kind === "number") {
    const cs = num.claim_slot;
    const es = num.evidence_slot?.kind === "number" ? num.evidence_slot : null;
    const claimedKey = `${cs.value}${cs.unit}`;
    const claimed =
      claim.slots.numbers.find((n) => `${n.value}${n.unit}` === claimedKey)?.raw ?? claimedKey;
    return {
      kind: "number",
      claimed,
      claimedCapitalized: false,
      reported: es !== null ? `${es.value}${es.unit}` : "?",
      detail: num.detail,
      decisive: num.decisive,
      verdictLabel: VERDICT_LABEL[result.verdict],
      checkLabel: humanCheck(num.check),
      basisLabel: humanBasis("mechanical_number_check"),
    };
  }
  const ent = decisive(
    (r) => r.result === "mismatch" && r.claim_slot.kind === "entity" && r.evidence_slot?.kind === "entity",
  );
  if (ent !== null && ent.claim_slot.kind === "entity" && ent.evidence_slot?.kind === "entity") {
    const cs = ent.claim_slot;
    const es = ent.evidence_slot;
    const claimEntity = claim.slots.entities.find((e) => e.normalized === cs.normalized);
    const title = (s: string) => s.replace(/\b\p{L}/gu, (m) => m.toUpperCase());
    // The record's detail is machine-written "<claim raw> vs <span raw>": the spellings
    // the document and the source actually use, unlike the lowercased normalized keys.
    const [claimRaw, spanRaw, ...extra] = ent.detail.split(" vs ");
    const spelled = extra.length === 0 && claimRaw !== undefined && spanRaw !== undefined;
    return {
      kind: "entity",
      claimed: spelled ? claimRaw : (claimEntity?.raw ?? cs.normalized),
      claimedCapitalized: false,
      reported: spelled ? spanRaw : title(es.normalized),
      detail: ent.detail,
      decisive: ent.decisive,
      verdictLabel: VERDICT_LABEL[result.verdict],
      checkLabel: humanCheck(ent.check),
      basisLabel: humanBasis("mechanical_entity_check"),
    };
  }
  return null;
}

// ---- Check records, in words -----------------------------------------------------

/** "rating:good|rating:excellent" → "good or excellent"; "comparison-county" → "comparison county". */
export function humanReferent(referent: string): string {
  return referent
    .replace(/rating:\{([^}]*)\}/g, (_m, list: string) => list.split(",").join(" or "))
    .replace(/rating:/g, "")
    .replaceAll("|", " or ")
    .replaceAll("-", " ")
    .trim();
}

export interface CheckLine {
  label: string;
  symbol: string;
  summary: string;
  result: CheckResult;
  decisive: boolean;
  /** false when the check had nothing to compare in this passage */
  applies: boolean;
}

const isTrend = (rec: MechanicalCheckRecord): boolean =>
  rec.claim_slot.kind === "qualifier" && rec.claim_slot.referent_class.startsWith("trend-");

/** One mechanical check record as a short, human line. Everything comes from the record. */
export function describeCheck(rec: MechanicalCheckRecord): CheckLine {
  const base = {
    symbol: checkSymbol(rec.result),
    result: rec.result,
    decisive: rec.decisive,
    applies: rec.result !== "not_applicable",
  };
  const c = rec.claim_slot;
  const e = rec.evidence_slot;
  if (!base.applies) {
    return { ...base, label: humanCheck(rec.check), summary: "Nothing comparable in this passage" };
  }
  if (rec.check === "scope_check" && c.kind === "qualifier" && e?.kind === "qualifier") {
    if (isTrend(rec)) return { ...base, label: "Direction of change", summary: rec.detail };
    const claimSide = humanReferent(c.referent_class);
    const spanSide = humanReferent(e.referent_class);
    const summary =
      rec.result === "match"
        ? `Same scope — ${claimSide}`
        : rec.result === "flag"
          ? `Claim says “${claimSide}”; the source says “${spanSide}”`
          : `Claim concerns “${claimSide}”; this passage concerns “${spanSide}”`;
    return { ...base, label: humanCheck(rec.check), summary };
  }
  if (c.kind === "number" && e?.kind === "number") {
    const claimV = slotValue(c);
    const spanV = slotValue(e);
    const summary =
      rec.check === "numeric_threshold"
        ? `${spanV} is ${rec.result === "match" ? "" : "not "}above ${claimV}`
        : `${claimV} ${rec.result === "match" ? "=" : "≠"} ${spanV}`;
    return { ...base, label: humanCheck(rec.check), summary };
  }
  const summary =
    rec.check === "entity_equality" && rec.result === "mismatch" ? rec.detail.replace(" vs ", " ≠ ") : rec.detail;
  return { ...base, label: humanCheck(rec.check), summary };
}

/** A relationship's checks, split into those that fired and those that had nothing to compare. */
export function checkLines(rel: Relationship): { fired: CheckLine[]; skipped: CheckLine[] } {
  const lines = rel.mechanical_checks.map(describeCheck);
  const rank = (l: CheckLine) => (l.decisive ? 0 : 1);
  return {
    fired: lines.filter((l) => l.applies).sort((a, b) => rank(a) - rank(b)),
    skipped: lines.filter((l) => !l.applies),
  };
}

/** The record that decided a contradiction, for contradictions with no number/entity pair to show. */
export function decisiveCheck(result: VerificationResult | undefined): CheckLine | null {
  const rec = result?.check_records.find((r) => r.decisive);
  return rec === undefined ? null : describeCheck(rec);
}

// ---- Quote highlighting (real strings only; absent needles are skipped) ------

export interface QuoteSegment {
  text: string;
  cls: "mk-claim" | "mk-source" | null;
}

/**
 * Segment a verbatim quote for emphasis. Every needle is a value extracted
 * from actual slot/check data (`42%`, `24%`, a normalized entity). Needles
 * that do not appear in the quote are ignored — nothing is fabricated.
 */
export function segmentQuote(quote: string, needles: { text: string; cls: "mk-claim" | "mk-source" }[]): QuoteSegment[] {
  type Hit = { start: number; end: number; cls: "mk-claim" | "mk-source"; len: number };
  const hits: Hit[] = [];
  const lowerQuote = quote.toLowerCase();
  for (const n of needles) {
    const needle = n.text.toLowerCase();
    if (needle.length === 0) continue;
    let from = 0;
    while (true) {
      const at = lowerQuote.indexOf(needle, from);
      if (at === -1) break;
      hits.push({ start: at, end: at + needle.length, cls: n.cls, len: needle.length });
      from = at + needle.length;
    }
  }
  if (hits.length === 0) return [{ text: quote, cls: null }];
  // Source hits win overlaps: a claim needle that overlaps a source value is
  // dropped, then remaining hits are laid out left-to-right (later hit wins an
  // exact-tie collision).
  const priority: Record<string, number> = { "mk-source": 2, "mk-claim": 1 };
  const overlapsSource = (h: Hit) =>
    hits.some(
      (o) => o.cls === "mk-source" && h.cls === "mk-claim" && h.start < o.end && o.start < h.end,
    );
  const ordered = hits
    .filter((h) => !overlapsSource(h))
    .sort((a, b) => a.start - b.start || (priority[b.cls] ?? 0) - (priority[a.cls] ?? 0));
  const kept: Hit[] = [];
  let cursor = -1;
  for (const h of ordered) {
    if (h.start < cursor) continue;
    kept.push(h);
    cursor = h.end;
  }
  const segments: QuoteSegment[] = [];
  let pos = 0;
  for (const h of kept) {
    if (pos < h.start) segments.push({ text: quote.slice(pos, h.start), cls: null });
    segments.push({ text: quote.slice(h.start, h.end), cls: h.cls });
    pos = h.end;
  }
  if (pos < quote.length) segments.push({ text: quote.slice(pos), cls: null });
  return segments;
}

/**
 * Emphasis needles for one (claim, span-relationship) pair, derived only from
 * real check records: the source's extracted value(s) and the claim's own.
 */
export function quoteNeedles(claim: Claim, rel: Relationship): { text: string; cls: "mk-claim" | "mk-source" }[] {
  const needles: { text: string; cls: "mk-claim" | "mk-source" }[] = [];
  const pushNumber = (slot: { kind: "number"; value: number; unit: string }, cls: "mk-claim" | "mk-source") => {
    const exact = claim.slots.numbers.find((n) => n.value === slot.value && n.unit === slot.unit);
    needles.push({ text: exact?.raw ?? `${slot.value}${slot.unit}`, cls });
  };
  for (const rec of rel.mechanical_checks) {
    const cs = rec.claim_slot;
    const es = rec.evidence_slot;
    if (cs.kind === "number") pushNumber(cs, "mk-claim");
    if (es !== null && es.kind === "number") pushNumber(es, "mk-source");
    if (cs.kind === "entity") {
      const normalized = cs.normalized;
      const e = claim.slots.entities.find((x) => x.normalized === normalized);
      if (e?.raw) needles.push({ text: e.raw, cls: "mk-claim" });
    }
    if (es !== null && es.kind === "entity" && es.normalized) {
      needles.push({ text: es.normalized, cls: "mk-source" });
    }
  }
  return needles;
}

// ---- Partial-support bookkeeping (from Result.remainder, never prose) --------

export function coveredParts(claim: Claim, result: VerificationResult | undefined): string[] {
  if (!result || result.remainder === null) return [];
  return claim.atomic_parts.filter((p) => !result.remainder?.includes(p));
}

export interface ClaimPart {
  text: string;
  state: "covered" | "uncovered" | null;
}

/**
 * The claim sentence cut into covered / uncovered / connecting text. Atomic parts
 * are validated substrings of the claim, so the pieces always join back
 * to the verbatim original.
 */
export function claimParts(claim: Claim, result: VerificationResult | undefined): ClaimPart[] {
  const text = claim.original_text;
  const marked: { start: number; end: number; state: "covered" | "uncovered" }[] = [];
  const place = (part: string, state: "covered" | "uncovered") => {
    const start = text.indexOf(part);
    if (part.length > 0 && start >= 0) marked.push({ start, end: start + part.length, state });
  };
  coveredParts(claim, result).forEach((p) => place(p, "covered"));
  (result?.remainder ?? []).forEach((p) => place(p, "uncovered"));
  marked.sort((a, b) => a.start - b.start);
  const out: ClaimPart[] = [];
  let pos = 0;
  for (const m of marked) {
    if (m.start < pos) continue; // overlapping parts: first one wins
    if (m.start > pos) out.push({ text: text.slice(pos, m.start), state: null });
    out.push({ text: text.slice(m.start, m.end), state: m.state });
    pos = m.end;
  }
  if (pos < text.length) out.push({ text: text.slice(pos), state: null });
  return out.length > 0 ? out : [{ text, state: null }];
}

export function insufficientReasons(relationships: Relationship[]): string[] {
  const set = new Set<string>();
  for (const r of relationships) {
    if (r.relationship_type === "related_insufficient" && r.insufficiency_reason) set.add(r.insufficiency_reason);
  }
  return [...set];
}

// ---- Evidence presentation ---------------------------------------------------

export interface EvidenceView {
  relationship: Relationship;
  span: EvidenceSpan;
  /** span quote re-verified against the source text it claims to come from */
  verbatim: boolean;
}

/**
 * Attach each relationship to its span and re-verify the quote against its
 * source. Relationships whose span is missing are dropped (nothing untraceable
 * renders); a span that fails re-verification is kept so the UI can say so.
 */
export function evidenceViews(relationships: Relationship[], spans: EvidenceSpan[], sources: Source[] = []): EvidenceView[] {
  const spanById = new Map(spans.map((s) => [s.evidence_id, s]));
  const sourceById = new Map(sources.map((s) => [s.source_id, s]));
  return relationships.flatMap((relationship) => {
    const span = spanById.get(relationship.evidence_id);
    if (span === undefined) return [];
    // Without sources to check against, fall back to the span's own recorded status.
    const verbatim = sources.length === 0 ? span.provenance_status === "verified" : isVerbatim(span, sourceById.get(span.source_id));
    return [{ relationship, span, verbatim }];
  });
}

const RELATIONSHIP_RANK: Record<RelationshipType, number> = {
  contradicts: 0,
  supports: 1,
  partially_supports: 2,
  related_insufficient: 3,
};

export interface EvidenceGroups {
  /** spans that decided (or fed) the verdict */
  primary: EvidenceView[];
  /** retrieved and relevant, but they do not establish the claim */
  related: EvidenceView[];
}

/**
 * Split evidence into what the verdict rests on and what was merely retrieved
 * nearby. For an INSUFFICIENT claim every span is a near miss — there, the near
 * misses ARE the evidence and are all primary.
 */
export function partitionEvidence(views: EvidenceView[]): EvidenceGroups {
  const sorted = [...views].sort(
    (a, b) => RELATIONSHIP_RANK[a.relationship.relationship_type] - RELATIONSHIP_RANK[b.relationship.relationship_type],
  );
  const related = sorted.filter((v) => v.relationship.relationship_type === "related_insufficient");
  const primary = sorted.filter((v) => v.relationship.relationship_type !== "related_insufficient");
  return primary.length > 0 ? { primary, related } : { primary: related, related: [] };
}

/**
 * The reason line for a near-miss. A mechanical reason (scope, numbers) always
 * says something true about this passage. The classifier's generic fallback
 * ("correlation, not causation") does only where it explains the claim's own
 * verdict — on a numeric or attribution claim it is noise, so it is not shown.
 */
export function nearMissReason(rel: Relationship, verdict: Verdict): string | null {
  if (rel.relationship_type !== "related_insufficient" || rel.insufficiency_reason === null) return null;
  return isMechanical(rel.reasoning_basis) || verdict === "INSUFFICIENT" ? rel.insufficiency_reason : null;
}

// ---- Document view: lines, headings, marked ranges -------------------------------

export interface DocMark {
  id: string;
  start: number;
  end: number;
  /** css class hook for the mark (verdict or relationship) */
  kind: string;
}

export interface DocSegment {
  text: string;
  start: number;
  end: number;
  /** ids of every mark covering this segment, in the order the marks were given */
  markIds: string[];
}

export interface DocLine {
  start: number;
  end: number;
  heading: 1 | 2 | 3 | null;
  segments: DocSegment[];
}

/**
 * Cut a canonical document into lines (headings recognised from its structure
 * tree) and cut each line at every mark boundary. Pure text bookkeeping: the
 * segments of every line join back to that line, and the lines join back to
 * canonical_text, so nothing the document says is added, dropped or reworded.
 */
export function documentLines(doc: CanonicalDocument, marks: DocMark[]): DocLine[] {
  const headings: StructureNode[] = [];
  const collect = (nodes: StructureNode[]) => nodes.forEach((n) => (headings.push(n), collect(n.children)));
  collect(doc.structure);
  headings.sort((a, b) => a.char_start - b.char_start);

  const lines: DocLine[] = [];
  let offset = 0;
  let next = 0;
  for (const text of doc.canonical_text.split("\n")) {
    const start = offset;
    const end = start + text.length;
    offset = end + 1;
    const node = headings[next];
    const heading = node !== undefined && node.title === text ? node.level : null;
    if (heading !== null) next++;

    const cuts = new Set<number>([start, end]);
    for (const m of marks) {
      if (m.end <= start || m.start >= end) continue;
      cuts.add(Math.max(m.start, start));
      cuts.add(Math.min(m.end, end));
    }
    const points = [...cuts].sort((a, b) => a - b);
    const segments: DocSegment[] = [];
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]!;
      const b = points[i + 1]!;
      segments.push({
        text: doc.canonical_text.slice(a, b),
        start: a,
        end: b,
        markIds: marks.filter((m) => m.start <= a && b <= m.end).map((m) => m.id),
      });
    }
    if (segments.length === 0) segments.push({ text: "", start, end, markIds: [] });
    lines.push({ start, end, heading, segments });
  }
  return lines;
}

/** One mark per claim in the audited document, styled by that claim's verdict. */
export function claimMarks(claims: Claim[], results: VerificationResult[]): DocMark[] {
  return claims.map((c) => ({
    id: c.claim_id,
    start: c.locator.char_start,
    end: c.locator.char_end,
    kind: VERDICT_CLASS[claimVerdict(c, results)],
  }));
}

/** One mark per span of the selected claim that lives in this source, styled by relationship. */
export function spanMarks(views: EvidenceView[], sourceId: string): DocMark[] {
  return views
    .filter((v) => v.span.source_id === sourceId && v.verbatim)
    .map((v) => ({
      id: v.span.evidence_id,
      start: v.span.locator.char_start,
      end: v.span.locator.char_end,
      kind: `rel-${v.relationship.relationship_type}`,
    }));
}

// ---- Failure wording ------------------------------------------------------------

export interface RunFailure {
  /** unreachable: the service never answered (static build, server stopped). pipeline: it answered with an error. */
  kind: "unreachable" | "pipeline";
  message: string;
}

/** A static build has one failure: its precomputed results file did not load. */
export function describeSnapshotFailure(): RunFailure {
  return { kind: "unreachable", message: "The precomputed results file for this audit could not be loaded." };
}

/** Say what actually happened: an unreachable service is not a failed verification. */
export function describeRunFailure(status: number | null, apiError: string | null): RunFailure {
  if (status === null || status === 404) {
    return {
      kind: "unreachable",
      message:
        "Proof could not reach its verification service. The interface needs the dev server (npm run ui) — a static build ships the interface only.",
    };
  }
  return { kind: "pipeline", message: apiError ?? `The verification service answered HTTP ${status}.` };
}
