// Expectations bootstrap — one-shot CLI: run the pipeline and write
// fixture_expectations.json from the verified output. The file is then
// FROZEN: it encodes expected behavior and is
// never regenerated silently.

import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { runFixture } from "./run-fixture.js";
import type { FixtureExpectations } from "../core/domain/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

async function main(): Promise<void> {
  const { output } = await runFixture({ persist: false });

  const sha256File = (p: string): string => {
    // Content hash must equal the parser's sha256Bytes of raw bytes.
    return createHash("sha256").update(new Uint8Array(fs.readFileSync(p))).digest("hex");
  };

  const relAnchor = (claimId: string) => {
    const claim = output.claims.find((c) => c.claim_id === claimId);
    return claim ? claim.original_text.slice(0, 40) : claimId;
  };

  const expectations: FixtureExpectations = {
    fixture_id: "canonical_9claim_v1",
    document: {
      path: "fixture/report_under_audit.md",
      content_hash: sha256File(path.join(REPO_ROOT, "fixture", "report_under_audit.md")),
    },
    sources: (
      [
        ["src_A", "source_A.md"],
        ["src_B", "source_B.md"],
        ["src_C", "source_C.md"],
        ["src_D", "source_D.md"],
        ["src_E", "source_E.md"],
      ] as const
    ).map(([source_id, file]) => ({
      source_id,
      path: `fixture/sources/${file}`,
      content_hash: sha256File(path.join(REPO_ROOT, "fixture", "sources", file)),
    })),
    expected_claims: output.claims.map((c) => ({
      claim_id: c.claim_id,
      text_contains: c.original_text.slice(0, 40),
      claim_anchor: c.original_text.slice(0, 40),
      claim_type: c.checkable ? c.claim_type : null,
      excluded_reason: c.excluded_reason,
      checkable: c.checkable,
      atomic_parts: c.atomic_parts,
    })),
    expected_relationships: output.relationships.map((r) => {
      const span = output.spans.find((s) => s.evidence_id === r.evidence_id);
      return {
        claim_id: r.claim_id,
        claim_anchor: relAnchor(r.claim_id),
        source_id: span?.source_id ?? "?",
        quote_contains: (span?.quote ?? "").slice(0, 40),
        relationship_type: r.relationship_type,
        reasoning_basis: r.reasoning_basis,
        mismatch_type: r.mismatch_type,
        insufficiency_reason: r.insufficiency_reason,
        atomic_support_parts: r.atomic_support?.parts ?? null,
      };
    }),
    expected_results: output.results.map((r) => {
      const rels = output.relationships.filter((x) => x.claim_id === r.claim_id);
      const decisive = rels.find((x) => x.relationship_type === "contradicts") ?? rels[0];
      return {
        claim_id: r.claim_id,
        verdict: r.verdict,
        mismatch_type: decisive?.mismatch_type ?? "none",
      };
    }),
    expected_ribbon: output.counts,
    adversarial_case_map: {
      A: ["cl_0006"], // citation mismatch (Vasquez/Webb)
      B: ["cl_0002"], // partial support (excellent ⊂ good-or-excellent)
      C: ["cl_0009"], // negation ("was flat")
      D: ["cl_0001"], // numerical mismatch (42% vs 24%)
      E: ["cl_0005", "cl_0006"], // entity mismatch (twelve/nine, Vasquez/Webb)
      F: ["cl_0005"], // temporal flag: 2018 note span vs 2026 claim — flag only
      G: ["cl_0002", "cl_0001"], // scope mismatch
      H: ["cl_0003"], // causal overreach
      I: ["cl_0004"], // missing evidence
      J: ["cl_0009"], // conflicting evidence (fell 41% vs flat)
    },
    distractor_regression: {
      claim_id: "cl_0001",
      distractor_span: {
        source_id: "src_A",
        quote: "ER utilization fell 41% in the comparison county",
      },
      forbidden: { relationship_types: ["supports", "partially_supports"] },
      required_on_claim_9: { relationship_type: "supports" },
    },
  };

  const outPath = path.join(REPO_ROOT, "fixture", "fixture_expectations.json");
  fs.writeFileSync(outPath, JSON.stringify(expectations, null, 2) + "\n", "utf8");
  console.log(`Wrote ${outPath}`);
  console.log(`Ribbon: ${JSON.stringify(output.counts)}`);
  console.log("Review the file, then freeze it (INV-19).");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
