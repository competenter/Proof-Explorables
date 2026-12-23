import type { Verdict } from "../../core/domain/index.js";
import type { Composition, Conclusion } from "../core/compose.js";
import type { Card } from "../core/scenario.js";

export const CONCLUSION: Record<Exclude<Conclusion, "NO_SELECTION">, { word: string; verdict: Verdict; tone: string }> = {
  SUPPORTED: { word: "Supported", verdict: "SUPPORTED", tone: "v-supported" },
  PARTIAL: { word: "Partially supported", verdict: "PARTIALLY_SUPPORTED", tone: "v-partial" },
  CONTRADICTED: { word: "Contradicted", verdict: "CONTRADICTED", tone: "v-contradicted" },
  INSUFFICIENT: { word: "Not enough evidence", verdict: "INSUFFICIENT", tone: "v-insufficient" },
  NO_USABLE_EVIDENCE: { word: "No usable evidence", verdict: "UNSUPPORTED", tone: "v-unsupported" },
};

export const PREDICTIONS = ["SUPPORTED", "PARTIAL", "CONTRADICTED", "INSUFFICIENT", "NO_USABLE_EVIDENCE"] as const;

export const ENGINE_WORD: Record<Verdict, string> = {
  SUPPORTED: "supported",
  PARTIALLY_SUPPORTED: "partially supported",
  CONTRADICTED: "contradicted",
  INSUFFICIENT: "insufficient evidence",
  UNSUPPORTED: "unsupported",
  NOT_CHECKABLE: "not checkable",
};

/**
 * The text after "Weak evidence:", or null when no part rests only on a weak
 * source. A contradiction is attributed to the cards that make it, never to the
 * weak source that sits on the other side.
 */
export function weakNote(
  result: Pick<Composition, "conclusion" | "parts">,
  titleOf: (id: string) => string,
): string | null {
  const weak = result.parts.flatMap((p, i) => (p.weakOnly ? [i + 1] : []));
  if (weak.length === 0 || result.conclusion === "NO_SELECTION") return null;
  const word = CONCLUSION[result.conclusion].word;
  const which = weak.length === 2 ? "both parts" : `part ${weak[0]}`;
  if (result.conclusion === "CONTRADICTED") {
    const sources = [...new Set(result.parts.flatMap((p) => p.contradictedBy))].map((id) => `“${titleOf(id)}”`);
    return `the support for ${which} comes only from an anonymous review. “${word}” does not come from that review. It comes from ${sources.join(" and ")}.`;
  }
  return `${which} ${weak.length === 2 ? "rest" : "rests"} only on an anonymous review. “${word}” here is only as good as that review.`;
}

export function reading(card: Card): string {
  if (card.role === "faulty") return "The engine reads this as contradicting part 1. That is a mistake, so it is not counted.";
  const parts = card.covers.length === 2 ? "both parts" : `part ${card.covers[0]! + 1} only`;
  switch (card.relationship) {
    case "supports":
      return "Supports both parts.";
    case "partially_supports":
      return `Supports ${parts}.`;
    case "contradicts":
      return `Contradicts ${parts}.`;
    default:
      return "Related to the claim, but not evidence for it.";
  }
}

/** Shown beside the engine's verdict. In this case only the two number checks can produce "contradicted". */
export const engineBasis = (verdict: Verdict): string =>
  verdict === "CONTRADICTED"
    ? "That verdict comes from the number check, not from a hand-written judgement."
    : "That verdict rests on judgements written by hand. The engine did not work them out from meaning.";

export const LIMITS: { title: string; body: string }[] = [
  {
    title: "It can miss a plain negation",
    body: "“The tile did not reduce attic heat” is read as not enough evidence, not as a contradiction, unless a person has judged that sentence.",
  },
  {
    title: "Its number check is crude",
    body: "Any percentage moving the same direction can count against the claim, even a paint price. “12 per cent”, “halved” or the opposite direction can slip past.",
  },
  {
    title: "It ignores citations",
    body: "A claim that names its source is still checked against every source on the table.",
  },
  {
    title: "Most judgements here were written by hand",
    body: "The engine does not work out support from meaning. Apart from the two number checks, this case tells it how each sentence relates to the claim.",
  },
  {
    title: "It does not track who said what",
    body: "Quotations and reported speech get no special treatment. Whether something “a review says” should count is decided by hand here, not worked out by the engine.",
  },
];

export interface Experiment {
  name: string;
  before: string[];
  after: string[];
  change: string;
}

export const EXPERIMENTS: Experiment[] = [
  { name: "Add matching words", before: ["S"], after: ["S", "K"], change: "add the brochure" },
  { name: "Take the evidence away", before: ["S", "K"], after: ["K"], change: "remove the lab headline" },
  { name: "Add a second figure", before: ["S"], after: ["S", "N"], change: "add the co-op logbook" },
  { name: "Read the whole sentence", before: ["S"], after: ["X"], change: "swap the headline for the full sentence" },
  { name: "Fill the gap", before: ["X"], after: ["X", "I"], change: "add the inspection record" },
  { name: "Keep only the weak source", before: ["S", "W"], after: ["W"], change: "remove the lab headline" },
  { name: "Fool the checker", before: ["K"], after: ["K", "F"], change: "add the shop sign" },
];
