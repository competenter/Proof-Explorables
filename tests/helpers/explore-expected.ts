// Expected behaviour, restated without using explore/core.

export function allSelections(): string[][] {
  const out: string[][] = [];
  for (const lab of ["", "S", "X"]) {
    for (let mask = 0; mask < 64; mask++) {
      const rest = ["K", "N", "I", "T", "W", "F"].filter((_, i) => mask & (1 << i));
      out.push(order([...(lab ? [lab] : []), ...rest]));
    }
  }
  return out;
}

/** Scenario order, which is the order the experiment reports. */
const order = (ids: string[]) => ["S", "X", "K", "N", "I", "T", "W", "F"].filter((id) => ids.includes(id));

export const key = (ids: string[]) => ids.join("") || "(none)";

export function expected(ids: string[]) {
  const has = (id: string) => ids.includes(id);
  const heat = has("S") || has("X") || has("W");
  const moss = has("S") || has("I") || has("W");

  let conclusion: string;
  if (has("N")) conclusion = "CONTRADICTED";
  else if (has("S") || has("W") || (has("X") && has("I"))) conclusion = "SUPPORTED";
  else if (has("X") || has("I")) conclusion = "PARTIAL";
  else if (has("K") || has("T")) conclusion = "INSUFFICIENT";
  else conclusion = ids.length === 0 ? "NO_SELECTION" : "NO_USABLE_EVIDENCE";

  const weakParts: number[] = [];
  if (has("W") && !has("S") && !has("X")) weakParts.push(0);
  if (has("W") && !has("S") && !has("I")) weakParts.push(1);

  let engine: string;
  if (has("N") || has("F")) engine = "CONTRADICTED";
  else if (has("S") || has("W")) engine = "SUPPORTED";
  else if (has("X") && has("I")) engine = "unavailable";
  else if (has("X") || has("I")) engine = "PARTIALLY_SUPPORTED";
  else if (has("K") || has("T")) engine = "INSUFFICIENT";
  else engine = "UNSUPPORTED";

  return {
    conclusion,
    disagreement: has("N") && heat,
    fault: has("F"),
    weakParts,
    disclosure: conclusion === "SUPPORTED" && has("X") && has("I"),
    // No single selected card covers the whole claim: only then has the page had to combine.
    composed: conclusion === "SUPPORTED" && has("X") && has("I") && !has("W"),
    engine,
    heat,
    moss,
  };
}

/** The exact weak-source message for a selection, or null when there is none. */
export function expectedWeakNote(ids: string[]): string | null {
  const { conclusion, weakParts } = expected(ids);
  if (weakParts.length === 0) return null;
  const which = weakParts.length === 2 ? "both parts" : `part ${weakParts[0]! + 1}`;
  if (conclusion === "CONTRADICTED") {
    return `Weak evidence: the support for ${which} comes only from an anonymous review. “Contradicted” does not come from that review. It comes from “Co-op logbook”.`;
  }
  const rest = weakParts.length === 2 ? "rest" : "rests";
  return `Weak evidence: ${which} ${rest} only on an anonymous review. “Supported” here is only as good as that review.`;
}

/** Selections where the weak review is the only support and the logbook contradicts. */
export const contradictedWeakSelections = () =>
  allSelections().filter((ids) => expected(ids).conclusion === "CONTRADICTED" && expected(ids).weakParts.length > 0);
