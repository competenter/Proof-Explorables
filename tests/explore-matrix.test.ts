// All 192 card selections, run through the real engine with the real wording.
// The expected values below are written out independently of explore/core.
import { beforeAll, describe, expect, it } from "vitest";
import { case1 } from "../explore/scenarios/case1.js";
import { runExperiment, type Experiment } from "../explore/core/run-experiment.js";
import { allSelections, expected, key } from "./helpers/explore-expected.js";

const results = new Map<string, Experiment>();
beforeAll(async () => {
  for (const ids of allSelections()) results.set(key(ids), await runExperiment(case1, ids));
});

const count = (test: (r: Experiment) => boolean) => [...results.values()].filter(test).length;
const engineOf = (r: Experiment) => (r.engine.status === "verdict" ? r.engine.verdict : "unavailable");

describe("the 192-state matrix", () => {
  it("has 192 distinct selections", () => {
    expect(results.size).toBe(192);
  });

  it.each(allSelections().map((ids) => [key(ids), ids] as const))("%s", (name, ids) => {
    const r = results.get(name)!;
    const e = expected(ids);
    expect(r.selected).toEqual(ids);
    expect(r.conclusion).toBe(e.conclusion);
    expect(r.disagreement).toBe(e.disagreement);
    expect(r.faults.length > 0).toBe(e.fault);
    expect(r.parts.flatMap((p, i) => (p.weakOnly ? [i] : []))).toEqual(e.weakParts);
    expect(r.combination).toEqual(e.disclosure ? ["X", "I"] : []);
    expect(r.composed).toBe(e.composed);
    expect(engineOf(r)).toBe(e.engine);
  });

  it("matches the specified state counts", () => {
    expect(count((r) => r.conclusion === "CONTRADICTED" && r.disagreement)).toBe(80);
    expect(count((r) => r.conclusion === "CONTRADICTED" && !r.disagreement)).toBe(16);
    expect(count((r) => r.conclusion === "SUPPORTED")).toBe(72);
    expect(count((r) => r.conclusion === "PARTIAL" && r.parts[0]!.establishedBy.length > 0)).toBe(8);
    expect(count((r) => r.conclusion === "PARTIAL" && r.parts[1]!.establishedBy.length > 0)).toBe(8);
    expect(count((r) => r.conclusion === "INSUFFICIENT")).toBe(6);
    expect(count((r) => r.conclusion === "NO_SELECTION")).toBe(1);
    expect(count((r) => r.conclusion === "NO_USABLE_EVIDENCE")).toBe(1);
  });

  it("matches the raw engine counts", () => {
    const raw = (v: string) => count((r) => engineOf(r) === v);
    expect([raw("CONTRADICTED"), raw("SUPPORTED"), raw("PARTIALLY_SUPPORTED"), raw("INSUFFICIENT"), raw("UNSUPPORTED"), raw("unavailable")])
      .toEqual([144, 32, 8, 3, 1, 4]);
  });

  it("differs from the engine in exactly 52 states: 48 faulty-card states and 4 crash states", () => {
    const same: Record<string, string> = { PARTIAL: "PARTIALLY_SUPPORTED", NO_SELECTION: "UNSUPPORTED" };
    const differs = (r: Experiment) => engineOf(r) !== (same[r.conclusion] ?? r.conclusion);
    expect(count(differs)).toBe(52);
    expect(count((r) => differs(r) && r.faults.length > 0 && !r.parts.some((p) => p.contradictedBy.length > 0))).toBe(48);
    expect(count((r) => differs(r) && r.engine.status === "unavailable")).toBe(4);
  });

  it("discloses the Stage 2 combination in 16 supported states, 8 of them composed", () => {
    expect(count((r) => r.combination.length > 0)).toBe(16);
    expect(count((r) => r.composed)).toBe(8);
  });
});
