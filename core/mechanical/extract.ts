// Mechanical slot extraction.5 (frozen v1 rules).

import type {
  DateSlot,
  EntitySlot,
  NumberSlot,
  QualifierSlot,
} from "../domain/index.js";
import type { Slots } from "../domain/index.js";

const SPELLED: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, spelled_seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20,
};
SPELLED["seventeen"] = 17;

const DECREASE_VERBS =
  /\b(?:reduced|reduction|fell|declined|decrease|decreased|dropped|lowered|down)\b/i;
const INCREASE_VERBS =
  /\b(?:increased|increase|grew|growth|rose|raised|up)\b/i;

/**
 * Number extraction: integers, decimals, thousands separators, percents,
 * currency, spelled numbers ≤ twenty. count_of numbers ("twelve counties") are
 * entity-domain; direction verbs are normalized.
 */
export function extractNumbers(text: string): NumberSlot[] {
  const slots: NumberSlot[] = [];
  const seen: { start: number; end: number }[] = [];

  const direction = (t: string): NumberSlot["direction"] => {
    if (DECREASE_VERBS.test(t)) return "decrease";
    if (INCREASE_VERBS.test(t) && !DECREASE_VERBS.test(t)) return "increase";
    return "none";
  };

  // Spelled numbers ≤ twenty with a following count noun → count_of.
  const spelledRe =
    /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\s+([a-z]+)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = spelledRe.exec(text)) !== null) {
    const word = (m[1] ?? "").toLowerCase();
    const noun = m[2] ?? "";
    const value = SPELLED[word];
    if (value === undefined) continue;
    // Count noun: plural noun following the number (not a stop word).
    if (/^(?:percent|and|of|in|by|to|times|hundred|thousand|million|billion|dollars|years?|months?|days?|hours?)$/.test(noun)) {
      continue; // not a count_of ("in 2026" handled by date; "ten percent" is a percent)
    }
    slots.push({
      value,
      unit: "",
      raw: m[0],
      role: "count_of",
      count_noun: noun,
      direction: "none",
    });
    seen.push({ start: m.index, end: m.index + m[0].length });
  }

  // Percent form first (so "42%" isn't double-extracted as bare 42).
  // NOTE: no \b after "%" — "%" is a non-word char, so \b would fail before
  // a space ("42% among"). "percent" is guarded by a letter lookahead instead.
  const percentRe = /(\d[\d,]*(?:\.\d+)?)\s?(?:%|percent(?![a-z]))/gi;
  while ((m = percentRe.exec(text)) !== null) {
    const value = parseNum(m[1] ?? "");
    if (value === null) continue;
    const window = text.slice(Math.max(0, m.index - 40), m.index + (m[0]?.length ?? 0) + 20);
    slots.push({
      value,
      unit: "%",
      raw: m[0],
      role: "magnitude",
      count_noun: null,
      direction: direction(window),
    });
    seen.push({ start: m.index, end: m.index + m[0].length });
  }

  // Currency: $1.2M, $3,400
  const currencyRe = /\$\s?(\d[\d,]*(?:\.\d+)?)(\s?(?:million|billion|m|k|bn))?\b/gi;
  while ((m = currencyRe.exec(text)) !== null) {
    if (overlaps(seen, m.index, m.index + m[0].length)) continue;
    let value = parseNum(m[1] ?? "");
    if (value === null) continue;
    const suffix = (m[2] ?? "").toLowerCase().trim();
    if (suffix.startsWith("million") || suffix === "m") value *= 1_000_000;
    if (suffix.startsWith("billion") || suffix === "bn") value *= 1_000_000_000;
    if (suffix === "k") value *= 1_000;
    slots.push({
      value,
      unit: "$",
      raw: m[0],
      role: "magnitude",
      count_noun: null,
      direction: direction(text.slice(Math.max(0, m.index - 40), m.index + m[0].length + 20)),
    });
    seen.push({ start: m.index, end: m.index + m[0].length });
  }

  // Bare numerals: integers, decimals, thousands separators (3,400; 87; 0.42)
  const bareRe = /(?<![\w.])(\d[\d,]*(?:\.\d+)?)(?![\w%])/g;
  while ((m = bareRe.exec(text)) !== null) {
    if (overlaps(seen, m.index, m.index + m[0].length)) continue;
    const value = parseNum(m[1] ?? "");
    if (value === null) continue;
    // Years (1800–2199, plain form) are date-domain, never magnitude numbers:
    // "2018" must not numerically compare against "3,400" (dates are
    // flag-only; a year vs a count is not a numeric mismatch).
    if (value >= 1800 && value <= 2199 && !(m[0] ?? "").includes(",") && !(m[0] ?? "").includes(".")) {
      continue;
    }
    const window = text.slice(Math.max(0, m.index - 40), m.index + m[0].length + 30);
    slots.push({
      value,
      unit: "",
      raw: m[0],
      role: "magnitude",
      count_noun: null,
      direction: direction(window),
    });
    seen.push({ start: m.index, end: m.index + m[0].length });
  }

  return slots;
}

function overlaps(seen: { start: number; end: number }[], start: number, end: number): boolean {
  return seen.some((s) => start < s.end && end > s.start);
}

function parseNum(s: string): number | null {
  const v = Number(s.replaceAll(",", ""));
  return Number.isFinite(v) ? v : null;
}

/**
 * Entity extraction: capitalized multi-word names not sentence-initial.
 * Honorific-stripped normalization happens in the comparator via EntityNormalizer;
 * here we store raw + a casefold/punctuation-strip default normalization.
 */
export function extractEntities(text: string): EntitySlot[] {
  const out: EntitySlot[] = [];
  // Honorific + Name (e.g., "Dr. Elena Vasquez")
  const honorificRe =
    /\b(?:Dr\.?|Mr\.?|Mrs\.?|Ms\.?|Prof\.?)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3})/g;
  let m: RegExpExecArray | null;
  while ((m = honorificRe.exec(text)) !== null) {
    const name = m[1] ?? "";
    if (name.length === 0) continue;
    out.push({ raw: `${(m[0].split(/\s+/)[0] ?? "")} ${name}`.trim(), normalized: normalizeEntityDefault(name) });
  }
  // Capitalized multi-word names (2–3 words).
  const capRe = /\b([A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,}){1,2})\b/g;
  while ((m = capRe.exec(text)) !== null) {
    const name = m[1] ?? "";
    if (isCommonWordPair(name)) continue;
    const norm = normalizeEntityDefault(name);
    if (out.some((e) => e.normalized === norm)) continue;
    out.push({ raw: name, normalized: norm });
  }
  return out;
}

function isCommonWordPair(s: string): boolean {
  return /^(?:The|This|That|These|Those|It|In|On|At|By|For|With|From|Program|Mobile|Fixed|Community|Health|County|Year|Next|An|As|But|And|Er)\b/i.test(s) ||
    /Results|Report|Program|County|Cohort|Notes|Ledger|Survey|Coverage|Clinic|Clinics|Patients|Participants|ER|Health/i.test(s.split(/\s+/).pop() ?? "");
}

export function normalizeEntityDefault(name: string): string {
  return name
    .replace(/^(?:Dr|Mr|Mrs|Ms|Prof)\.?\s+/i, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Date extraction: ISO normalization; unresolvable fuzzy strings → no slot. */
export function extractDates(text: string): DateSlot[] {
  const out: DateSlot[] = [];
  const byRe = /\bby\s+(20\d{2}|19\d{2})\b/gi;
  const inRe = /\bin\s+(20\d{2}|19\d{2})\b/gi;
  const sinceRe = /\bsince\s+(20\d{2}|19\d{2})\b/gi;
  let m: RegExpExecArray | null;
  const push = (raw: string, iso: string, dir: DateSlot["direction"]) =>
    out.push({ raw, iso, precision: "year", direction: dir });
  while ((m = byRe.exec(text)) !== null) push(m[0], m[1] ?? "", "by");
  while ((m = inRe.exec(text)) !== null) push(m[0], m[1] ?? "", "in");
  while ((m = sinceRe.exec(text)) !== null) push(m[0], m[1] ?? "", "since");
  return out;
}

/**
 * Qualifier extraction: prepositional/population/rating phrases mapped
 * through the referent registry — see mechanical/scope.ts.
 */
export function extractQualifiers(text: string, registry: (q: string) => string | null): QualifierSlot[] {
  const out: QualifierSlot[] = [];
  let m: RegExpExecArray | null;
  const patterns = [
    /\bamong\s+([a-z][a-z\s-]{2,40}?)(?=[,.;]|$|\s[a-z]+\s+in\s)/gi,
    /\bin\s+the\s+([a-z][a-z\s-]{2,40}?)(?=[,.;]|$)/gi,
    /\brated?[^,.]*?\bas\b/gi,
  ];
  for (const re of patterns) {
    while ((m = re.exec(text)) !== null) {
      const raw = m[0];
      const cls = registry(raw.toLowerCase());
      if (cls) out.push({ raw, kind: kindFor(raw), referent_class: cls });
    }
  }
  // Rating words: "excellent", "good or excellent", "positively"
  const ratingRe = /\b(good or excellent|excellent|positively|good)\b/gi;
  while ((m = ratingRe.exec(text)) !== null) {
    const cls = registry((m[1] ?? "").toLowerCase());
    if (cls && !out.some((q) => q.raw.toLowerCase().includes((m as RegExpExecArray)[1] ?? ""))) {
      out.push({ raw: m[0], kind: "rating", referent_class: cls });
    }
  }
  return out;
}

function kindFor(raw: string): QualifierSlot["kind"] {
  if (/\bamong\b|\bcounty\b|\bcohort\b|\bpatients\b|\bclinics\b/.test(raw)) return "population";
  if (/\bexcellent\b|\bgood\b|\bpositively\b/.test(raw)) return "rating";
  return "other";
}

/** Extract every slot kind from one text. */
export function extractSlots(text: string, registry: (q: string) => string | null): Slots {
  return {
    numbers: extractNumbers(text),
    entities: extractEntities(text),
    dates: extractDates(text),
    qualifiers: extractQualifiers(text, registry),
  };
}
