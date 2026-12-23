// The browser hash and document stand-ins, and pins on the four known engine limits.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseDocument } from "../adapters/documents/index.js";
import { applyDecomposition, constructClaims } from "../core/claims/index.js";
import { case1 } from "../explore/scenarios/case1.js";
import { createHash as browserHash, sha256 } from "../explore/core/sha256.js";
import { sentenceDocument } from "../explore/core/document.js";
import { buildClaim, runEngine } from "../explore/core/run-experiment.js";
import type { Card, Scenario } from "../explore/core/scenario.js";

describe("browser SHA-256", () => {
  const inputs = ["", "abc", "héllo — ünïcode 🧱", "a".repeat(55), "a".repeat(56), "a".repeat(64), "x".repeat(10_000)];
  it.each(inputs)("matches node:crypto (%#)", (input) => {
    const want = createHash("sha256").update(input, "utf8").digest("hex");
    expect(sha256(new TextEncoder().encode(input))).toBe(want);
    expect(browserHash("sha256").update(input, "utf8").digest("hex")).toBe(want);
  });
  it("supports nothing else", () => {
    expect(() => browserHash("md5")).toThrow();
  });
});

describe("sentence documents", () => {
  it.each([case1.claim, ...case1.cards.map((c) => c.sentence)])("match the engine's text parser: %s", async (text) => {
    const parsed = await parseDocument({ fileName: "a.txt", bytes: new TextEncoder().encode(text) }, { role: "source", source_id: "a" });
    const made = sentenceDocument(text, "source", "a");
    expect(made.canonical_text).toBe(parsed.canonical_text);
    expect(made.content_hash).toBe(parsed.content_hash);
    expect(made.document_id).toBe(parsed.document_id);
    expect(made.structure).toEqual(parsed.structure);
  });
});

// These are limits of the unchanged engine. If one of these tests fails, the
// engine changed: review the case and the page's warnings.
describe("known engine limitations", () => {
  const read = async (sentence: string, judged?: Card["relationship"]) => {
    const only: Card = {
      ...case1.cards[0]!,
      id: "L",
      sentence,
      relationship: judged ?? "related_insufficient",
      covers: [],
      decidedBy: judged ? "author" : "rule",
    };
    const scenario: Scenario = { ...case1, cards: [only] };
    return (await runEngine(scenario, buildClaim(scenario), [only])).relationships[0]!.relationship_type;
  };
  const tile = "the brindle roof tile";

  it("L-1 misses a negation unless a person judges it", async () => {
    const sentence = `Trials show ${tile} did not reduce attic heat.`;
    expect(await read(sentence)).toBe("related_insufficient");
    expect(await read(sentence, "contradicts")).toBe("contradicts");
  });

  it("L-2 reads an unrelated percentage as a contradiction", async () => {
    expect(await read(case1.cards.find((c) => c.id === "F")!.sentence)).toBe("contradicts");
  });

  it.each([
    `Logs show ${tile} reduced attic heat by 12 per cent.`,
    `Logs show ${tile} increased attic heat by 30%.`,
    `Logs show ${tile} halved attic heat.`,
  ])("L-3 misses a number contradiction: %s", async (sentence) => {
    expect(await read(sentence)).toBe("related_insufficient");
  });

  it("L-4 ignores citations: a claim citing one source is checked against all of them", async () => {
    const text = case1.claim.replace(".", " [Source S].");
    const doc = await parseDocument({ fileName: "c.txt", bytes: new TextEncoder().encode(text) }, { role: "audited" });
    const [built] = constructClaims([{ original_text: doc.canonical_text, proposed_type: null, proposed_excluded_reason: null }], doc).claims;
    const claim = applyDecomposition(built!, case1.parts);
    const outcome = await runEngine(case1, claim, case1.cards.filter((c) => c.id === "S" || c.id === "N"));
    expect(outcome.relationships).toHaveLength(2);
    expect(outcome.result!.verdict).toBe("CONTRADICTED");
  });

  it("L-5 computes no support without a hand-written judgement", async () => {
    expect(await read(case1.cards[0]!.sentence)).toBe("related_insufficient");
  });
});
