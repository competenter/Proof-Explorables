// Run orchestration — (full pipeline) + persistence wiring.
// Assembles one VerificationRun for one audited document + ≤5 sources.

import * as fs from "node:fs";
import * as path from "node:path";
import type {
  AIClassifier,
  AIExplainer,
  CanonicalDocument,
  Claim,
  ClaimProposal,
  EntityNormalizer,
  Explanation,
  EvidenceSpan,
  Relationship,
  Ribbon,
  Source,
  VerificationResult,
} from "../../core/domain/index.js";
import { runId } from "../../core/domain/index.js";
import { sha256Bytes } from "../../core/provenance/index.js";
import { constructClaims, applyDecomposition } from "../../core/claims/index.js";
import { InMemoryRetriever } from "../../adapters/retrieval/index.js";
import { parseDocument, type RawFile } from "../../adapters/documents/index.js";
import { generateExplanation } from "../../adapters/ai/index.js";
import { verifyClaim, snapshotSpanState } from "../verify/index.js";
import { resetSpanAllocator } from "../../core/provenance/index.js";
import { ribbonFrom } from "../../core/verdict/index.js";

export interface RunInput {
  document: RawFile;
  sources: (RawFile & { source_id: string })[];
  /** Cached claim proposals (fixture) — else the classifier proposes. */
  cachedProposals?: ClaimProposal[] | null;
  /** Cached decompositions keyed by claim anchor substring. */
  cachedDecompositions?: Record<string, string[]> | null;
  normalizer: EntityNormalizer;
  classifier: AIClassifier;
  explainer: AIExplainer | null;
  runsDir?: string;
}

export interface RunOutput {
  run_id: string;
  document: CanonicalDocument;
  sources: Source[];
  claims: Claim[];
  spans: EvidenceSpan[];
  relationships: Relationship[];
  results: VerificationResult[];
  explanations: Explanation[];
  counts: Ribbon;
  stage_status: { stage: string; status: "ok" | "failed" | "skipped"; note?: string }[];
  discarded_claims: { proposal: string; reason: string }[];
  started_at: string;
  finished_at: string;
}

export async function executeRun(input: RunInput): Promise<RunOutput> {
  const startedAt = new Date().toISOString();
  const stageStatus: RunOutput["stage_status"] = [];

  // Deterministic ID allocation per run: counters restart at 1.
  resetSpanAllocator(1);

  // 1–2. Ingest + parse the audited document (: unparseable → abort).
  let document: CanonicalDocument;
  try {
    document = await parseDocument(input.document, { role: "audited" });
    stageStatus.push({ stage: "parse_document", status: "ok" });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    stageStatus.push({ stage: "parse_document", status: "failed", note: msg });
    throw new Error(`Audited document could not be parsed: ${msg}`);
  }

  // Sources: unparseable → excluded + note; run continues.
  const sources: Source[] = [];
  for (const sf of input.sources) {
    try {
      const doc = await parseDocument(sf, { role: "source", source_id: sf.source_id, display_name: sf.fileName });
      sources.push({ source_id: sf.source_id, document: doc, title: sf.fileName });
      stageStatus.push({ stage: `parse_source_${sf.source_id}`, status: "ok" });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      stageStatus.push({ stage: `parse_source_${sf.source_id}`, status: "failed", note: `excluded: ${msg}` });
    }
  }

  // 3. Claim extraction: AI proposes → mechanical re-anchors + feature-verifies.
  const proposals = input.cachedProposals ?? (await input.classifier.proposeClaims(document));
  const { claims: initialClaims, log } = constructClaims(proposals, document);
  stageStatus.push({
    stage: "claim_extraction",
    status: "ok",
    note: `${initialClaims.length} claims, ${log.discarded.length} discarded`,
  });

  // 7. Decomposition: cached (validated) or classifier-proposed, substring-validated.
  const claims: Claim[] = [];
  for (const c of initialClaims) {
    if (!c.checkable) {
      claims.push(c);
      continue;
    }
    // exact-key lookup. Substring keys let any compound claim
    // CONTAINING the anchor inherit the fixture's decomposition (: the
    // decomposition is authored per fixture claim). An exact match means the
    // cached decomposition belongs to precisely this claim text.
    const anchorKey = Object.keys(input.cachedDecompositions ?? {}).find(
      (k) => c.original_text === k,
    );
    const parts =
      anchorKey !== undefined
        ? (input.cachedDecompositions?.[anchorKey] ?? null)
        : await input.classifier.proposeDecomposition(c);
    claims.push(applyDecomposition(c, parts ?? [c.original_text]));
  }

  // 5. Retrieval over the corpus.
  const retriever = new InMemoryRetriever(sources);
  stageStatus.push({ stage: "retrieval", status: "ok", note: `${retriever.N} sentences indexed` });

  // 5–10. Per-claim verification.
  const spans: EvidenceSpan[] = [];
  const relationships: Relationship[] = [];
  const results: VerificationResult[] = [];
  for (const claim of claims) {
    const v = await verifyClaim(claim, {
      retriever,
      classifier: input.classifier,
      normalizer: input.normalizer,
      sources,
    }, startedAt);
    spans.push(...v.spans);
    relationships.push(...v.relationships);
    if (v.result !== null) results.push(v.result);
  }
  stageStatus.push({ stage: "verification", status: "ok", note: `${results.length} results` });

  // Snapshot verification_state onto spans.
  const resultById = new Map(results.map((r) => [r.claim_id, r.verdict]));
  const snapshotted = spans.map((s) => {
    const v = resultById.get(s.claim_id);
    return v !== undefined ? snapshotSpanState(s, v) : s;
  });

  // 11. Explanation — failure-isolated, non-blocking.
  const explanations: Explanation[] = [];
  let expOrder = 1;
  for (const claim of claims) {
    const result = results.find((r) => r.claim_id === claim.claim_id);
    if (result === undefined) continue;
    explanations.push(
      await generateExplanation(
        claim, result,
        relationships.filter((r) => r.claim_id === claim.claim_id),
        snapshotted,
        expOrder++, startedAt, input.explainer,
      ),
    );
  }
  stageStatus.push({ stage: "explanation", status: "ok", note: `${explanations.length} explanations` });

  // Ribbon counts.
  const counts = ribbonFrom(results, claims);

  const finishedAt = new Date().toISOString();
  const docHash16 = document.content_hash.slice(0, 16);
  const output: RunOutput = {
    run_id: runId(docHash16, finishedAt),
    document,
    sources,
    claims,
    spans: snapshotted,
    relationships,
    results,
    explanations,
    counts,
    stage_status: stageStatus,
    discarded_claims: log.discarded,
    started_at: startedAt,
    finished_at: finishedAt,
  };

  // 12. Persist when a runs directory is provided.
  if (input.runsDir !== undefined) {
    try {
      persistRun(output, input.runsDir);
      stageStatus.push({ stage: "persist", status: "ok" });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      stageStatus.push({ stage: "persist", status: "failed", note: msg });
    }
  }

  return output;
}

/** layout: runs/<run_id>/{run,claims,spans,relationships,results,explanations}.json */
export function persistRun(output: RunOutput, runsDir: string): string {
  const dir = path.join(runsDir, output.run_id.replaceAll("runs/", ""));
  fs.mkdirSync(dir, { recursive: true });

  const runMeta = {
    run_id: output.run_id,
    document_ref: {
      document_id: output.document.document_id,
      content_hash: output.document.content_hash,
      display_name: output.document.display_name,
    },
    source_refs: output.sources.map((s) => ({
      source_id: s.source_id,
      content_hash: s.document.content_hash,
      display_name: s.document.display_name,
    })),
    config: {
      ai_temperature: 0 as const,
      provider: "fixture-cache+heuristic",
      bm25: { k1: 1.2, b: 0.75, top_k: 10 },
    },
    input_hashes: {
      document: output.document.content_hash,
      sources: output.sources.map((s) => s.document.content_hash),
    },
    stage_status: output.stage_status,
    counts: output.counts,
    started_at: output.started_at,
    finished_at: output.finished_at,
  };
  writeJson(path.join(dir, "run.json"), runMeta);
  writeJson(path.join(dir, "claims.json"), output.claims);
  writeJson(path.join(dir, "spans.json"), output.spans);
  writeJson(path.join(dir, "relationships.json"), output.relationships);
  writeJson(path.join(dir, "results.json"), output.results);
  writeJson(path.join(dir, "explanations.json"), output.explanations);
  return dir;
}

function writeJson(p: string, data: unknown): void {
  fs.writeFileSync(p, JSON.stringify(data, null, 2), "utf8");
}

export { sha256Bytes };
