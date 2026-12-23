// R-1 complementary partials, R-2 repeated text, R-3 fixture versus engine faults.
import { describe, expect, it, vi } from "vitest";
import { verifyClaim } from "../application/verify/index.js";
import { DomainAssertionError } from "../core/domain/index.js";
import { case1 } from "../explore/scenarios/case1.js";
import { buildClaim, CardMismatchError, runEngine, runExperiment } from "../explore/core/run-experiment.js";
import { ValidationError, validateScenario, type ValidationCode } from "../explore/core/validate.js";
import { diagnose } from "../explore/core/diagnose.js";
import type { Card, Scenario } from "../explore/core/scenario.js";

const card = (id: string) => case1.cards.find((c) => c.id === id)!;
const withCard = (id: string, change: Partial<Card>): Scenario => ({
  ...case1,
  cards: case1.cards.map((c) => (c.id === id ? { ...c, ...change } : c)),
});

function codeOf(scenario: Scenario): ValidationCode | "none" {
  try {
    validateScenario(scenario);
    return "none";
  } catch (e) {
    if (e instanceof ValidationError) return e.code;
    throw e;
  }
}

describe("R-1 complementary partial cards", () => {
  it.each([["", ""], ["K", ""], ["", "T"], ["K", "T"]])("combines X and I with %s %s, where the engine crashes", async (k, t) => {
    const ids = ["X", k, "I", t].filter(Boolean);
    const r = await runExperiment(case1, ids);
    expect(r).toMatchObject({ conclusion: "SUPPORTED", composed: true, combination: ["X", "I"], engine: { status: "unavailable" } });

    const cards = case1.cards.filter((c) => ids.includes(c.id));
    const direct = runEngine(case1, buildClaim(case1), cards);
    await expect(direct).rejects.toBeInstanceOf(DomainAssertionError);
    await expect(runEngine(case1, buildClaim(case1), cards)).rejects.toThrow("empty remainder");
  });

  it.each([["X", 1], ["I", 0]] as const)("%s alone leaves one part unproven", async (id, unproven) => {
    const r = await runExperiment(case1, [id]);
    expect(r.conclusion).toBe("PARTIAL");
    expect(r.parts[unproven]!.establishedBy).toEqual([]);
  });

  it("does not call partials on the same part supported", async () => {
    const sameHalf = withCard("I", {
      covers: [0],
      sentence: "Inspectors recorded that the brindle roof tile reduced heat in the attic.",
    });
    const r = await runExperiment(sameHalf, ["X", "I"]);
    expect(r).toMatchObject({ conclusion: "PARTIAL", combination: [] });
  });

  it("rejects a complementary pair from one origin", () => {
    expect(codeOf(withCard("I", { origin: card("X").origin }))).toBe("SAME_ORIGIN");
  });

  it.each([[[]], [[2]], [[1, 1]], [[0, 1]]])("rejects partial judgement parts %j", (covers) => {
    expect(codeOf(withCard("I", { covers }))).toBe("INVALID_PARTS");
  });

  it("lets a contradiction override the combination", async () => {
    expect((await runExperiment(case1, ["X", "N", "I"])).conclusion).toBe("CONTRADICTED");
  });

  it("keeps the faulty card out of the combination and shows the engine result", async () => {
    const r = await runExperiment(case1, ["X", "I", "F"]);
    expect(r).toMatchObject({
      conclusion: "SUPPORTED",
      faults: ["F"],
      combination: ["X", "I"],
      engine: { status: "verdict", verdict: "CONTRADICTED" },
    });
    expect(r.parts.flatMap((p) => [...p.establishedBy, ...p.contradictedBy])).not.toContain("F");
  });
});

describe("R-2 repeated text is not independent context", () => {
  const s = card("S").sentence;
  const x = card("X");

  it("accepts the real fuller version", () => {
    expect(codeOf(case1)).toBe("none");
  });

  it.each<[string, Scenario, ValidationCode]>([
    ["X equal to S but for case and punctuation", withCard("X", { sentence: s.toUpperCase().replace(".", " !") }), "DUPLICATE_TEXT"],
    ["W copying S", withCard("W", { sentence: s }), "DUPLICATE_TEXT"],
    ["I contained in another card", withCard("W", { sentence: `A review says ${card("I").sentence.toLowerCase()}` }), "REPEATED_TEXT"],
    ["context repeating its own sentence twice", withCard("X", { context: `${x.sentence} ${x.sentence}` }), "REPEATED_TEXT"],
    ["context repeating other text twice", withCard("X", { context: "Logged on site. Logged on site." }), "REPEATED_TEXT"],
    ["context containing S", withCard("X", { context: `${s} Panels faced south.` }), "REPEATED_TEXT"],
    ["no declared limit", withCard("X", { addedLimit: undefined }), "NO_ADDED_LIMIT"],
    ["empty limit", withCard("X", { addedLimit: { phrase: " ", limitsPart: 1 } }), "NO_ADDED_LIMIT"],
    ["limit already in S", withCard("X", { addedLimit: { phrase: "kept moss off", limitsPart: 1 } }), "NO_ADDED_LIMIT"],
    ["limit on a part X still claims", withCard("X", { addedLimit: { phrase: x.addedLimit!.phrase, limitsPart: 0 } }), "NO_ADDED_LIMIT"],
    ["S followed by a second sentence", withCard("X", { sentence: `${s} The moss watch was too short to count as evidence.` }), "MULTI_SENTENCE"],
    ["X judged as full support", withCard("X", { relationship: "supports" }), "INVALID_CONTEXT"],
    ["X from a different origin", withCard("X", { origin: "someone-else" }), "INVALID_CONTEXT"],
  ])("rejects %s", (_name, scenario, code) => {
    expect(codeOf(scenario)).toBe(code);
  });

  it("changes the conclusion when the real fuller version replaces S", async () => {
    expect((await runExperiment(case1, ["S"])).conclusion).toBe("SUPPORTED");
    expect((await runExperiment(case1, ["X"])).conclusion).toBe("PARTIAL");
  });

  it("refuses to run S and X together, since they are one source", async () => {
    await expect(runExperiment(case1, ["S", "X"])).rejects.toMatchObject({ code: "EXCLUSIVE_CARDS" });
    expect(card("S").origin).toBe(card("X").origin);
  });
});

describe("R-3 invalid fixtures are told apart from engine failures", () => {
  const n = (sentence: string) => withCard("N", { sentence });
  const base = "Our own logging shows the brindle roof tile";

  it.each<[ValidationCode, Scenario]>([
    ["NUMBER_FORMAT", n(`${base} reduced attic heat by 12 per cent.`)],
    ["NO_PERCENT", n(`${base} reduced attic heat by a small amount.`)],
    ["NO_DIRECTION", n(`${base} measured attic heat at 12%.`)],
    ["VAGUE_WORDING", n(`${base} reduced attic heat by about 12%.`)],
    ["STRAY_PERCENT", withCard("K", { sentence: "The brindle roof tile brochure mentions 55% attic heat." })],
    ["WRONG_PERCENT", n(`${base} reduced attic heat by 30%.`)],
    ["BANNED_WORD", withCard("K", { sentence: "The brindle roof tile has a good brochure on attic heat and moss." })],
    ["INVALID_FAULT", withCard("F", { fault: undefined })],
    ["INVALID_CLAIM", { ...case1, parts: ["The brindle roof tile", "kept moss off the roof"] }],
    ["DUPLICATE_ID", withCard("T", { id: "K" })],
  ])("reports %s", (code, scenario) => {
    expect(codeOf(scenario)).toBe(code);
  });

  it("never runs the engine on an invalid fixture", async () => {
    const spy = vi.fn(verifyClaim);
    await expect(runExperiment(n(`${base} reduced attic heat by 12 per cent.`), ["N"], spy)).rejects.toBeInstanceOf(ValidationError);
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([[["S", "S"], "REPEATED_CARD"], [["Z"], "UNKNOWN_CARD"]] as const)("rejects selection %j", async (ids, code) => {
    await expect(runExperiment(case1, ids)).rejects.toMatchObject({ code });
  });

  it.each(["N", "F"])("reads %s with the number rule and no hand-written judgement", async (id) => {
    const bare: Scenario = { ...case1, cards: [card(id)] };
    const outcome = await runEngine(bare, buildClaim(bare), bare.cards);
    expect(outcome.relationships[0]).toMatchObject({ relationship_type: "contradicts", reasoning_basis: "mechanical_number_check" });
  });

  it("passes the control pair: a different number contradicts, the same number does not", async () => {
    const control = async (percent: number) => {
      const only = { ...card("N"), sentence: `The brindle roof tile reduced attic heat by ${percent}%.` };
      const outcome = await runEngine({ ...case1, cards: [] }, buildClaim(case1), [only]);
      return outcome.relationships[0]!.relationship_type;
    };
    expect(await control(12)).toBe("contradicts");
    expect(await control(30)).toBe("related_insufficient");
  });

  it("gives no conclusion when the engine reads a card differently", async () => {
    const mismatch = withCard("N", { relationship: "supports", covers: [0, 1] });
    await expect(runExperiment(mismatch, ["N"])).rejects.toBeInstanceOf(CardMismatchError);
  });

  it("propagates engine errors instead of guessing a result", async () => {
    const broken = vi.fn(async () => {
      throw new Error("engine down");
    });
    await expect(runExperiment(case1, ["S"], broken)).rejects.toThrow("engine down");
    await expect(runExperiment(case1, ["S"])).resolves.toMatchObject({ conclusion: "SUPPORTED" });
  });

  it("leaves a mismatch unresolved until a control has run", () => {
    expect(diagnose({ validationError: true, mismatch: true })).toBe("INVALID_FIXTURE");
    expect(diagnose({ validationError: false, mismatch: false })).toBe("OK");
    expect(diagnose({ validationError: false, mismatch: true })).toBe("UNRESOLVED");
    expect(diagnose({ validationError: false, mismatch: true, controlPasses: true })).toBe("UNRESOLVED");
    expect(diagnose({ validationError: false, mismatch: true, controlPasses: false })).toBe("ENGINE_REGRESSION");
  });
});
