// Explanation wording — advisory prose must be grounded in check records, spelled
// the way the document and source spell things, and must never restate evidence
// (the evidence card already shows the verbatim quote; an explanation that repeats
// it reads as a second, unverified copy).

import { describe, expect, it } from "vitest";
import { runFixture } from "../cli/run-fixture.js";

async function bodies() {
  const { output } = await runFixture({ persist: false });
  const body = (id: string) => output.explanations.find((e) => e.claim_id === id)?.body ?? "";
  return { output, body };
}

describe("template explanations", () => {
  it("entity contradictions keep the original spelling of both names", async () => {
    const { body } = await bodies();
    expect(body("cl_0006")).toBe(
      "The cited source refers to Dr. Marcus Webb, which conflicts with Dr. Elena Vasquez stated in the document.",
    );
    expect(body("cl_0005")).toBe(
      "The cited source refers to nine counties, which conflicts with twelve counties stated in the document.",
    );
  });

  it("the canonical numeric beat is unchanged", async () => {
    const { body } = await bodies();
    expect(body("cl_0001")).toBe("The cited source reports 24%, which conflicts with the 42% stated in the document.");
  });

  it("partial support names the remainder without doubled punctuation", async () => {
    const { body } = await bodies();
    expect(body("cl_0002")).toBe(
      'Evidence covers part of the claim, not all of it. Not covered: with 87% describing the service as "excellent."',
    );
  });

  it("support is grounded in the threshold record, not a re-quoted span", async () => {
    const { body } = await bodies();
    expect(body("cl_0008")).toBe(
      "The cited span entails the entire claim: it reports 87%, above the 80% threshold.",
    );
  });

  it("a negation contradiction states the opposite without restating the evidence", async () => {
    const { body } = await bodies();
    expect(body("cl_0009")).toBe("The cited source states the opposite of the claim.");
  });

  it("no explanation repeats a source quote or carries doubled sentence punctuation", async () => {
    const { output } = await bodies();
    for (const e of output.explanations) {
      for (const s of output.spans.filter((x) => x.claim_id === e.claim_id)) {
        expect(e.body, `${e.claim_id} restates ${s.evidence_id}`).not.toContain(s.quote);
      }
      expect(e.body, e.claim_id).not.toMatch(/\.["”]?\.(?:\s|$)/);
    }
  });
});
