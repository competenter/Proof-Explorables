// The weak-source message must name the source that is actually responsible.
import { describe, expect, it } from "vitest";
import { case1 } from "../explore/scenarios/case1.js";
import { runExperiment } from "../explore/core/run-experiment.js";
import { weakNote } from "../explore/ui/text.js";
import { allSelections, contradictedWeakSelections, expectedWeakNote, key } from "./helpers/explore-expected.js";

const noteFor = async (ids: string[]) => {
  const note = weakNote(await runExperiment(case1, ids), (id) => case1.cards.find((c) => c.id === id)!.title);
  return note === null ? null : `Weak evidence: ${note}`;
};

describe("weak-source attribution", () => {
  it("has 24 selections where the logbook contradicts what only the review supports", () => {
    expect(contradictedWeakSelections()).toHaveLength(24);
  });

  it.each(contradictedWeakSelections().map((ids) => [key(ids), ids] as const))("%s blames the logbook", async (_name, ids) => {
    const note = await noteFor(ids);
    expect(note).toBe(expectedWeakNote(ids));
    expect(note).toContain("It comes from “Co-op logbook”.");
    expect(note).not.toContain("only as good as that review");
  });

  it("gives the exact message, or none, for all 192 selections", async () => {
    for (const ids of allSelections()) expect(await noteFor(ids), key(ids)).toBe(expectedWeakNote(ids));
  });
});
