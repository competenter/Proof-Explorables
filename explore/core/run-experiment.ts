// Runs the real engine on the selected cards, checks that it reads each card the
// way the scenario declares, then composes the explorable's conclusion.

import { verifyClaim } from "../../application/verify/verify.js";
import { applyDecomposition, constructClaims } from "../../core/claims/claims.js";
import { resetSpanAllocator } from "../../core/provenance/capture.js";
import { normalizeEntityDefault } from "../../core/mechanical/extract.js";
import { FixtureClassifier, HeuristicClassifier, type CachedClassification } from "../../adapters/ai/fixture-classifier.js";
import { InMemoryRetriever } from "../../adapters/retrieval/retrieval.js";
import type { AIClassifier, Claim, Source, Verdict } from "../../core/domain/index.js";
import { compose, engineCannotReduce, type Composition } from "./compose.js";
import { FIXED_TIME, sentenceDocument } from "./document.js";
import type { Card, Scenario } from "./scenario.js";
import { validateScenario, validateSelection } from "./validate.js";

export type EngineResult =
  | { status: "verdict"; verdict: Verdict }
  /** The engine would throw on this selection, so it has no verdict. */
  | { status: "unavailable" };

export interface Experiment extends Composition {
  selected: string[];
  engine: EngineResult;
}

/** The engine did not read a card as the scenario declares, so no conclusion is given. */
export class CardMismatchError extends Error {
  constructor(readonly cardId: string, detail: string) {
    super(`card ${cardId}: ${detail}`);
    this.name = "CardMismatchError";
  }
}

export function buildClaim(scenario: Scenario): Claim {
  const doc = sentenceDocument(scenario.claim, "audited", null);
  const [claim] = constructClaims(
    [{ original_text: scenario.claim, proposed_type: null, proposed_excluded_reason: null }],
    doc,
  ).claims;
  if (claim === undefined || !claim.checkable) throw new Error("the scenario claim is not checkable");
  return applyDecomposition(claim, scenario.parts);
}

export async function runEngine(scenario: Scenario, claim: Claim, cards: Card[], verify = verifyClaim) {
  const sources: Source[] = cards.map((c) => ({
    source_id: c.id,
    title: c.sourceName,
    document: sentenceDocument(c.sentence, "source", c.id),
  }));
  const cache: CachedClassification[] = scenario.cards
    .filter((c) => c.decidedBy === "author")
    .map((c) => ({
      claim_anchor: claim.original_text,
      span_anchor: sentenceDocument(c.sentence, "source", c.id).canonical_text,
      relationship_type: c.relationship,
      ...(c.covers.length > 0 ? { entailed_parts: c.covers } : {}),
      ...(c.insufficiency !== undefined ? { insufficiency_reason: c.insufficiency } : {}),
    }));
  // Records which spans no author judgement matched.
  const unjudged = new Set<string>();
  const heuristic = new HeuristicClassifier();
  const fallback: AIClassifier = {
    proposeClaims: (d) => heuristic.proposeClaims(d),
    proposeDecomposition: (c) => heuristic.proposeDecomposition(c),
    classifyRelationship: (c, span, scope) => {
      unjudged.add(span.source_id);
      return heuristic.classifyRelationship(c, span, scope);
    },
  };
  const outcome = await verify(
    claim,
    {
      retriever: new InMemoryRetriever(sources),
      classifier: new FixtureClassifier(cache, fallback),
      normalizer: { normalize: normalizeEntityDefault },
      sources,
    },
    FIXED_TIME,
  );
  return { ...outcome, unjudged };
}

function checkCard(card: Card, outcome: Awaited<ReturnType<typeof runEngine>>): void {
  const [relationship, ...extra] = outcome.relationships;
  if (relationship === undefined || extra.length > 0) {
    throw new CardMismatchError(card.id, "the engine did not produce exactly one relationship");
  }
  if (relationship.relationship_type !== card.relationship) {
    throw new CardMismatchError(card.id, `declared ${card.relationship}, engine read ${relationship.relationship_type}`);
  }
  const byRule = relationship.mechanical_checks.some((r) => r.decisive);
  const byAuthor = !byRule && !outcome.unjudged.has(card.id);
  if (card.decidedBy === "rule" ? !byRule : !byAuthor) {
    throw new CardMismatchError(card.id, `not decided by ${card.decidedBy} as declared`);
  }
}

async function execute(scenario: Scenario, ids: readonly string[], verify: typeof verifyClaim): Promise<Experiment> {
  validateScenario(scenario);
  const selected = validateSelection(scenario, ids);
  resetSpanAllocator(1);
  const claim = buildClaim(scenario);
  // One card at a time cannot trigger the reducer crash.
  for (const card of selected) checkCard(card, await runEngine(scenario, claim, [card], verify));

  const partCount = scenario.parts.length;
  let engine: EngineResult;
  if (engineCannotReduce(partCount, selected)) {
    engine = { status: "unavailable" };
  } else {
    const whole = await runEngine(scenario, claim, selected, verify);
    if (whole.result === null || whole.relationships.length !== selected.length) {
      throw new Error("the engine dropped a selected card");
    }
    engine = { status: "verdict", verdict: whole.result.verdict };
  }
  return { selected: selected.map((c) => c.id), engine, ...compose(partCount, selected) };
}

// The engine numbers evidence with a module-level counter, so experiments queue.
let queue: Promise<unknown> = Promise.resolve();

export function runExperiment(
  scenario: Scenario,
  ids: readonly string[],
  verify: typeof verifyClaim = verifyClaim,
): Promise<Experiment> {
  const next = queue.then(() => execute(scenario, ids, verify));
  queue = next.catch(() => undefined);
  return next;
}
