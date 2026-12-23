// The explorable's own conclusion, computed from the cards' verified relationships.
// This is not the engine: it ignores faulty cards and can combine partial cards.

import type { Card } from "./scenario.js";

export type Conclusion =
  | "CONTRADICTED"
  | "SUPPORTED"
  | "PARTIAL"
  | "INSUFFICIENT"
  | "NO_SELECTION"
  | "NO_USABLE_EVIDENCE";

export interface PartStatus {
  establishedBy: string[];
  contradictedBy: string[];
  /** Established, but only by weak sources. */
  weakOnly: boolean;
}

export interface Composition {
  conclusion: Conclusion;
  parts: PartStatus[];
  /** The same part is both established and contradicted. */
  disagreement: boolean;
  /** No single card covers the whole claim. */
  composed: boolean;
  /** Ids of faulty cards that were selected and ignored. */
  faults: string[];
  /** The partial cards that together cover the claim, when the result is SUPPORTED. */
  combination: string[];
}

export function compose(partCount: number, selected: readonly Card[]): Composition {
  const usable = selected.filter((c) => c.role !== "faulty");
  const establishing = usable.filter((c) => c.relationship === "supports" || c.relationship === "partially_supports");
  const parts: PartStatus[] = Array.from({ length: partCount }, (_, i) => {
    const established = establishing.filter((c) => c.covers.includes(i));
    return {
      establishedBy: established.map((c) => c.id),
      contradictedBy: usable.filter((c) => c.relationship === "contradicts" && c.covers.includes(i)).map((c) => c.id),
      weakOnly: established.length > 0 && established.every((c) => c.role === "weak"),
    };
  });

  const covered = parts.filter((p) => p.establishedBy.length > 0).length;
  let conclusion: Conclusion;
  if (parts.some((p) => p.contradictedBy.length > 0)) conclusion = "CONTRADICTED";
  else if (covered === partCount) conclusion = "SUPPORTED";
  else if (covered > 0) conclusion = "PARTIAL";
  else if (usable.length > 0) conclusion = "INSUFFICIENT";
  else conclusion = selected.length === 0 ? "NO_SELECTION" : "NO_USABLE_EVIDENCE";

  const partials = usable.filter((c) => c.relationship === "partially_supports");
  const partialsCover = new Set(partials.flatMap((c) => c.covers)).size === partCount;

  return {
    conclusion,
    parts,
    disagreement: parts.some((p) => p.establishedBy.length > 0 && p.contradictedBy.length > 0),
    composed: conclusion === "SUPPORTED" && !establishing.some((c) => c.covers.length === partCount),
    faults: selected.filter((c) => c.role === "faulty").map((c) => c.id),
    combination: conclusion === "SUPPORTED" && partialsCover ? partials.map((c) => c.id) : [],
  };
}

/**
 * True for the selections on which the engine's reducer throws "empty
 * remainder": no contradiction, no full support, and partial cards that together
 * cover every part.
 */
export function engineCannotReduce(partCount: number, selected: readonly Card[]): boolean {
  if (selected.some((c) => c.relationship === "contradicts" || c.relationship === "supports")) return false;
  const covered = selected.filter((c) => c.relationship === "partially_supports").flatMap((c) => c.covers);
  return new Set(covered).size === partCount;
}
