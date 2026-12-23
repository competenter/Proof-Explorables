// Fixture checks that run before the engine does. A failure here says the
// scenario is badly written; it says nothing about the engine.

import { canonicalize } from "../../core/provenance/canonicalize.js";
import { extractNumbers } from "../../core/mechanical/extract.js";
import { splitSentences } from "../../adapters/retrieval/retrieval.js";
import type { Card, Scenario } from "./scenario.js";

export type ValidationCode =
  | "INVALID_CLAIM" | "DUPLICATE_ID" | "INVALID_PARTS" | "SAME_ORIGIN" | "INVALID_FAULT"
  | "DUPLICATE_TEXT" | "REPEATED_TEXT" | "NO_ADDED_LIMIT" | "MULTI_SENTENCE" | "INVALID_CONTEXT"
  | "NUMBER_FORMAT" | "NO_PERCENT" | "NO_DIRECTION" | "VAGUE_WORDING" | "STRAY_PERCENT"
  | "WRONG_PERCENT" | "BANNED_WORD"
  | "UNKNOWN_CARD" | "REPEATED_CARD" | "EXCLUSIVE_CARDS";

export class ValidationError extends Error {
  constructor(readonly code: ValidationCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = "ValidationError";
  }
}

function fail(code: ValidationCode, detail: string): never {
  throw new ValidationError(code, detail);
}

/** Canonical, case-folded, punctuation-free words, padded so matches are whole words. */
export function normalizeText(text: string): string {
  const words = canonicalize(text).toLowerCase().replace(/[^\p{L}\p{N}%]+/gu, " ").trim();
  return ` ${words} `;
}

const SPELLED =
  "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred";
const PERCENT = /\d[\d,]*(?:\.\d+)?\s?(?:%|percent(?![a-z]))/gi;
const NUMBER_FORMAT = new RegExp(`\\bper[\\s-]+cent\\b|\\b(?:${SPELLED})[\\s-]+percent`, "i");
const VAGUE = /\b(?:half|halved|quarter|third|tenth|about|around|roughly|nearly|almost|barely|up to|over|under|more than|less than)\b/i;
const BANNED = new RegExp(
  `\\b(?:good|excellent|positively|enrolled patients?|participating clinics?|pilot cohort|comparison count(?:y|ies)|we expect|i believe|should|flat|unchanged|stable|no change|(?:18|19|20|21)\\d\\d|${SPELLED})\\b`,
  "i",
);
const CAPITALISED_PAIR = /\b[A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}\b/;

const percents = (s: string) => (s.match(PERCENT) ?? []).map((p) => Number.parseFloat(p.replaceAll(",", "")));
const magnitude = (s: string) => extractNumbers(s).find((n) => n.role === "magnitude" && n.unit === "%");

export function validateScenario(scenario: Scenario): void {
  const { claim, parts, cards } = scenario;
  const claimPercent = percents(parts[0]);
  const claimDirection = magnitude(parts[0])?.direction;
  if (
    !parts.every((p) => p.length > 0 && claim.includes(p)) ||
    claimPercent.length !== 1 ||
    (claimDirection !== "increase" && claimDirection !== "decrease") ||
    extractNumbers(parts[1]).length > 0
  ) {
    fail("INVALID_CLAIM", "part 1 needs one directed percentage and part 2 no number");
  }

  const byId = new Map(cards.map((c) => [c.id, c]));
  if (byId.size !== cards.length) fail("DUPLICATE_ID", "card ids must be unique");

  for (const c of cards) {
    const partsValid = c.covers.every((p) => p === 0 || p === 1) && new Set(c.covers).size === c.covers.length;
    const partialValid = c.relationship !== "partially_supports" || (c.covers.length > 0 && c.covers.length < parts.length);
    if (!partsValid || !partialValid) fail("INVALID_PARTS", c.id);
  }

  const partials = cards.filter((c) => c.relationship === "partially_supports");
  for (const [i, a] of partials.entries()) {
    for (const b of partials.slice(i + 1)) {
      if (a.origin === b.origin && new Set([...a.covers, ...b.covers]).size > a.covers.length) {
        fail("SAME_ORIGIN", `${a.id} and ${b.id}`);
      }
    }
  }

  for (const c of cards) {
    const marked = c.fault !== undefined;
    if (marked !== (c.role === "faulty") || (marked && (c.decidedBy !== "rule" || c.fault!.trim() === ""))) {
      fail("INVALID_FAULT", c.id);
    }
  }

  checkRepeatedText(cards);

  for (const c of cards) checkWording(c, claimPercent[0]!, claimDirection);
}

function checkRepeatedText(cards: Card[]): void {
  const sentences = cards.map((c) => ({ card: c, text: normalizeText(c.sentence) }));
  for (const [i, a] of sentences.entries()) {
    for (const b of sentences.slice(i + 1)) {
      if (a.text === b.text) fail("DUPLICATE_TEXT", `${a.card.id} and ${b.card.id}`);
    }
  }
  for (const a of sentences) {
    for (const b of sentences) {
      if (a !== b && b.text.includes(a.text) && b.card.extends !== a.card.id) {
        fail("REPEATED_TEXT", `${a.card.id} is copied inside ${b.card.id}`);
      }
    }
  }
  for (const c of cards) {
    const context = normalizeText(c.context);
    let rest = context;
    for (const other of sentences) {
      if (!context.includes(other.text)) continue;
      if (other.card !== c) fail("REPEATED_TEXT", `context of ${c.id} copies ${other.card.id}`);
      rest = rest.split(other.text).join(" ");
    }
    const own = splitSentences(c.context).map((s) => normalizeText(s.text));
    if (rest.trim() === "" || new Set(own).size !== own.length) fail("REPEATED_TEXT", `context of ${c.id}`);
  }
  for (const c of cards) {
    if (c.extends === undefined) continue;
    const base = cards.find((b) => b.id === c.extends);
    const limit = c.addedLimit;
    const phrase = limit ? normalizeText(limit.phrase) : "  ";
    if (
      base === undefined ||
      limit === undefined ||
      phrase.trim() === "" ||
      !normalizeText(c.sentence).includes(phrase) ||
      normalizeText(base.sentence).includes(phrase) ||
      c.covers.includes(limit.limitsPart) ||
      !(limit.limitsPart === 0 || limit.limitsPart === 1)
    ) {
      fail("NO_ADDED_LIMIT", c.id);
    }
  }
  for (const c of cards) {
    if (splitSentences(c.sentence).length !== 1) fail("MULTI_SENTENCE", c.id);
  }
  for (const c of cards) {
    if (c.extends === undefined) continue;
    const base = cards.find((b) => b.id === c.extends)!;
    if (c.relationship !== "partially_supports" || c.origin !== base.origin) fail("INVALID_CONTEXT", c.id);
  }
}

function checkWording(card: Card, claimPercent: number, claimDirection: string): void {
  const { id, sentence } = card;
  const found = percents(sentence);
  const rule = card.decidedBy === "rule";
  if (NUMBER_FORMAT.test(sentence)) fail("NUMBER_FORMAT", id);
  if (rule && found.length === 0) fail("NO_PERCENT", id);
  if (rule && magnitude(sentence)?.direction !== claimDirection) fail("NO_DIRECTION", id);
  if (rule && VAGUE.test(sentence)) fail("VAGUE_WORDING", id);
  if (!rule) {
    const offTopicPart = card.covers.length > 0 && !card.covers.includes(0);
    if (found.some((p) => offTopicPart || p !== claimPercent)) fail("STRAY_PERCENT", id);
  }
  if (rule && (found.length !== 1 || found[0] === claimPercent)) fail("WRONG_PERCENT", id);
  if (BANNED.test(sentence) || CAPITALISED_PAIR.test(sentence)) fail("BANNED_WORD", id);
}

export function validateSelection(scenario: Scenario, ids: readonly string[]): Card[] {
  if (new Set(ids).size !== ids.length) fail("REPEATED_CARD", ids.join(","));
  for (const id of ids) {
    if (!scenario.cards.some((c) => c.id === id)) fail("UNKNOWN_CARD", id);
  }
  const selected = scenario.cards.filter((c) => ids.includes(c.id));
  for (const c of selected) {
    if (c.extends !== undefined && ids.includes(c.extends)) fail("EXCLUSIVE_CARDS", `${c.extends} and ${c.id}`);
  }
  return selected;
}
