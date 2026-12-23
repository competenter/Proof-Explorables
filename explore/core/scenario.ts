import type { RelationshipType } from "../../core/domain/index.js";

export type PartIndex = 0 | 1;

export interface Card {
  id: string;
  /** Neutral heading; must not give away how the card counts. */
  title: string;
  sourceName: string;
  /** Who produced the material. Two cards from one origin are not independent. */
  origin: string;
  /** The single sentence the engine reads. */
  sentence: string;
  /** Shown beside the sentence. Never read by the engine. */
  context: string;
  relationship: RelationshipType;
  /** Parts of the claim the card establishes or contradicts. Declared by the author. */
  covers: number[];
  /** "author": a hand-written judgement. "rule": the engine's number check. */
  decidedBy: "author" | "rule";
  /** Why a partial or related card is not enough (author cards only). */
  insufficiency?: string;
  /** Shown after testing: what the card teaches. */
  note: string;
  role: "evidence" | "weak" | "faulty";
  /** Required on the faulty card only: why its engine result is wrong. */
  fault?: string;
  /** A fuller version of another card. The two cannot be selected together. */
  extends?: string;
  addedLimit?: { phrase: string; limitsPart: number };
}

export interface Scenario {
  claim: string;
  parts: [string, string];
  cards: Card[];
}
