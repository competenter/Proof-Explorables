// CLI fixture runner, the primary debugging surface:
// Proof fixture → real verification → structured result, printed for inspection.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { executeRun } from "../application/index.js";
import { FixtureClassifier, HeuristicClassifier } from "../adapters/ai/index.js";
import type { CachedClassification } from "../adapters/ai/index.js";
import type { EntityNormalizer, FixtureExpectations, ClaimProposal } from "../core/domain/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");

// ---- Entity normalizer (frozen v1 ruleset as data,) ----
const ALIASES: Record<string, string> = {};
const normalizer: EntityNormalizer = {
  normalize(name: string): string {
    let n = name
      .replace(/^(?:Dr|Mr|Mrs|Ms|Prof)\.?\s+/i, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, "")
      .replace(/\s+/g, " ")
      .trim();
    return ALIASES[n] ?? n;
  },
};

export function loadCachedProposals(): ClaimProposal[] | null {
  const p = path.join(REPO_ROOT, "fixture", "cached_proposals.json");
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf8")) as ClaimProposal[];
}

/** Cached per-(claim, span) classifications (temperature-0 stabilized). */
export function loadCachedClassifications(): CachedClassification[] {
  const p = path.join(REPO_ROOT, "fixture", "cached_classifications.json");
  if (!fs.existsSync(p)) return [];
  const raw = JSON.parse(fs.readFileSync(p, "utf8")) as CachedClassification[];
  return Array.isArray(raw) ? raw : [raw];
}

/** Cached atomic-part decompositions keyed by claim-anchor substring. */
export function loadCachedDecompositions(): Record<string, string[]> {
  const p = path.join(REPO_ROOT, "fixture", "cached_decompositions.json");
  if (!fs.existsSync(p)) return {};
  return JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, string[]>;
}

export function loadExpectations(): FixtureExpectations | null {
  const p = path.join(REPO_ROOT, "fixture", "fixture_expectations.json");
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf8")) as FixtureExpectations;
}

export async function runFixture(options: { persist?: boolean } = {}) {
  const readFile = (p: string) => new Uint8Array(fs.readFileSync(p));

  const document = {
    fileName: "report_under_audit.md",
    bytes: readFile(path.join(REPO_ROOT, "fixture", "report_under_audit.md")),
  };
  const sourceDefs = [
    ["src_A", "source_A.md"],
    ["src_B", "source_B.md"],
    ["src_C", "source_C.md"],
    ["src_D", "source_D.md"],
    ["src_E", "source_E.md"],
  ] as const;
  const sources = sourceDefs.map(([id, file]) => ({
    source_id: id,
    fileName: file,
    bytes: readFile(path.join(REPO_ROOT, "fixture", "sources", file)),
  }));

  const expectations = loadExpectations();
  // Fixture cache = shipped, hand-audited classification anchors.
  const cached = loadCachedClassifications();
  const cachedDecompositions = loadCachedDecompositions();

  const fallback = new HeuristicClassifier();
  const classifier = new FixtureClassifier(cached, fallback);

  const output = await executeRun({
    document,
    sources,
    cachedProposals: loadCachedProposals(),
    cachedDecompositions,
    normalizer,
    classifier,
    explainer: null, // template explanations (deterministic Stage 3)
    runsDir: options.persist === true ? path.join(REPO_ROOT, "runs") : undefined,
  });

  return { output, expectations };
}

/** Diff a run against fixture expectations. Returns mismatch strings. */
export function diffExpectations(
  output: import("../application/index.js").RunOutput,
  expectations: FixtureExpectations,
): string[] {
  const problems: string[] = [];
  const byClaim = new Map(output.results.map((r) => [r.claim_id, r]));

  for (const er of expectations.expected_results) {
    const actual = byClaim.get(er.claim_id);
    if (actual === undefined) {
      problems.push(`${er.claim_id}: no result`);
      continue;
    }
    if (actual.verdict !== er.verdict) {
      problems.push(`${er.claim_id}: verdict ${actual.verdict} ≠ expected ${er.verdict}`);
    }
  }

  // Distractor regression (, both directions).
  const dr = expectations.distractor_regression;
  const cl1Rels = output.relationships.filter((r) => r.claim_id === dr.claim_id);
  const distractorSpan = output.spans.find(
    (s) => s.claim_id === dr.claim_id && s.source_id === dr.distractor_span.source_id && s.quote.includes("41%"),
  );
  if (distractorSpan !== undefined) {
    const rel = cl1Rels.find((r) => r.evidence_id === distractorSpan.evidence_id);
    if (rel === undefined) {
      problems.push(`distractor: expected a near-miss relationship on ${dr.claim_id}`);
    } else if ((dr.forbidden.relationship_types as string[]).includes(rel.relationship_type)) {
      problems.push(`distractor: forbidden relationship ${rel.relationship_type} on ${dr.claim_id}`);
    }
  } else {
    problems.push(`distractor: 41% span not captured for ${dr.claim_id}`);
  }
  const cl9 = output.claims.find((c) => c.claim_id === "cl_0009");
  const cl9Rels = cl9
    ? output.relationships.filter((r) => r.claim_id === cl9.claim_id)
    : [];
  const cl9Support = cl9Rels.find((r) => r.relationship_type === dr.required_on_claim_9.relationship_type);
  if (cl9Support === undefined) {
    problems.push("distractor: claim 9 lacks the required supports relationship (41% span)");
  }

  const counts = output.counts;
  const expRibbon = expectations.expected_ribbon;
  for (const k of Object.keys(expRibbon) as (keyof typeof expRibbon)[]) {
    if (counts[k] !== expRibbon[k]) {
      problems.push(`ribbon.${k}: ${counts[k]} ≠ expected ${expRibbon[k]}`);
    }
  }
  return problems;
}

async function main(): Promise<void> {
  const { output, expectations } = await runFixture({ persist: true });
  const c = output.counts;
  console.log("=== Proof fixture run ===");
  console.log(
    `Ribbon: ${c.total} claims · ${c.supported} supported · ${c.partially_supported} partially supported · ` +
      `${c.contradicted} contradicted · ${c.insufficient} insufficient · ${c.unsupported} unsupported · ` +
      `${c.not_checkable} not checkable`,
  );
  console.log("");
  for (const claim of output.claims) {
    const result = output.results.find((r) => r.claim_id === claim.claim_id);
    const rels = output.relationships.filter((r) => r.claim_id === claim.claim_id);
    const exp = explanationsOf(output, claim.claim_id);
    console.log(`${claim.claim_id} [${claim.checkable ? claim.claim_type : `NOT_CHECKABLE:${claim.excluded_reason}`}] ${verdictOf(result)}`);
    console.log(`  "${claim.original_text}"`);
    for (const r of rels) {
      const span = output.spans.find((s) => s.evidence_id === r.evidence_id);
      console.log(
        `    ${r.relationship_type} ← ${span?.source_id ?? "?"} (${r.reasoning_basis}${r.mismatch_type !== "none" ? `, ${r.mismatch_type}` : ""})` +
          ` "${(span?.quote ?? "").slice(0, 80)}"`,
      );
    }
    if (exp !== null) console.log(`  why: ${exp}`);
    console.log("");
  }
  if (expectations !== null) {
    const problems = diffExpectations(output, expectations);
    if (problems.length === 0) console.log("Expectations diff: PASS");
    else {
      console.log("Expectations diff: FAIL");
      for (const p of problems) console.log(`  - ${p}`);
      process.exitCode = 1;
    }
  } else {
    console.log("No fixture_expectations.json yet — run `npm run fixture:expectations` to author it.");
  }
}

function verdictOf(r: import("../application/index.js").RunOutput["results"][number] | undefined): string {
  return r === undefined ? "NOT_CHECKABLE" : r.verdict;
}
function explanationsOf(output: import("../application/index.js").RunOutput, claimId: string): string | null {
  return output.explanations.find((e) => e.claim_id === claimId)?.body ?? null;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
