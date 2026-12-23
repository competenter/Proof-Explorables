// The disclosures must still describe what the fixture actually produces.
import { describe, expect, it } from "vitest";
import { runFixture } from "../cli/run-fixture.js";
import { AUDIT_LIMITS, CLAIM_WARNINGS } from "../ui/disclosures.js";

describe("audit disclosures", () => {
  it("warns about a claim that is still contradicted by a name mismatch alone", async () => {
    const { output } = await runFixture({ persist: false });
    expect(Object.keys(CLAIM_WARNINGS)).toEqual(["cl_0006"]);
    const rels = output.relationships.filter((r) => r.claim_id === "cl_0006" && r.relationship_type === "contradicts");
    expect(output.results.find((r) => r.claim_id === "cl_0006")?.verdict).toBe("CONTRADICTED");
    expect(rels.map((r) => r.mismatch_type)).toEqual(["entity"]);
    const passage = output.spans.find((s) => s.evidence_id === rels[0]!.evidence_id)!.quote;
    expect(passage).toContain("a different program");
    for (const name of ["Dr. Elena Vasquez", "Dr. Marcus Webb"]) expect(CLAIM_WARNINGS["cl_0006"]).toContain(name);
  });

  it("is right that only hand-written judgements mark support in this audit", async () => {
    const { output } = await runFixture({ persist: false });
    const supporting = output.relationships.filter((r) => r.relationship_type.endsWith("supports"));
    expect(supporting.map((r) => r.claim_id).sort()).toEqual(["cl_0002", "cl_0008", "cl_0009"]);
  });

  it("lists five limitations", () => {
    expect(AUDIT_LIMITS).toHaveLength(5);
  });
});
