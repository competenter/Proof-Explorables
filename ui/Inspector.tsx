// The inspector: the chain for ONE claim, in the order a reviewer needs it —
// claim → verdict → the decisive fact → the evidence (verbatim, located, verified,
// with the checks that apply to that passage) → related passages → advisory explanation.
// Pure projection of the pipeline output; the only logic here is what to show first.

import type { Ref } from "react";
import type { RunOutput } from "../application/index.js";
import type { Claim, Explanation, Relationship, VerificationResult, Verdict } from "../core/domain/index.js";
import { CLAIM_WARNINGS } from "./disclosures.js";
import { Glyph } from "./Glyph.js";
import {
  VERDICT_CLASS,
  VERDICT_LABEL,
  charRange,
  checkLines,
  claimParts,
  claimVerdict,
  decisiveCheck,
  emptyEvidenceBody,
  evidenceViews,
  humanExcluded,
  humanRelationship,
  humanType,
  insufficientReasons,
  keyComparison,
  locationLabel,
  nearMissReason,
  partitionEvidence,
  quoteNeedles,
  relationshipBasisLabel,
  segmentQuote,
  sourceNames,
  type EvidenceGroups,
  type EvidenceView,
} from "./present.js";

/** Everything the inspector (and the source view) needs about the selected claim. */
export interface ClaimView {
  claim: Claim;
  result: VerificationResult | undefined;
  verdict: Verdict;
  rels: Relationship[];
  views: EvidenceView[];
  groups: EvidenceGroups;
  explanation: Explanation | null;
}

export function buildClaimView(output: RunOutput, claim: Claim): ClaimView {
  const rels = output.relationships.filter((r) => r.claim_id === claim.claim_id);
  const views = evidenceViews(rels, output.spans, output.sources);
  return {
    claim,
    result: output.results.find((r) => r.claim_id === claim.claim_id),
    verdict: claimVerdict(claim, output.results),
    rels,
    views,
    groups: partitionEvidence(views),
    explanation: output.explanations.find((e) => e.claim_id === claim.claim_id) ?? null,
  };
}

interface InspectorProps {
  output: RunOutput;
  view: ClaimView | null;
  /** 1-based place in the review queue (0 when the claim is outside the current filter) */
  position: number;
  total: number;
  queueLabel: string;
  compact: boolean;
  open: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  onStep: (delta: 1 | -1) => void;
  onClose: () => void;
  onOpenSource: (sourceId: string, spanId: string) => void;
}

export function Inspector({ output, view, position, total, queueLabel, compact, open, headingRef, onStep, onClose, onOpenSource }: InspectorProps) {
  if (view === null) {
    return (
      <aside className="inspector is-empty" aria-label="Claim inspection" hidden={compact}>
        <p className="empty-note">Select a claim in the document to inspect the evidence behind its verdict.</p>
      </aside>
    );
  }
  const { claim, result, verdict, groups, explanation } = view;
  const cls = VERDICT_CLASS[verdict];

  return (
    <aside className={`inspector ${compact ? "is-sheet" : ""}`} aria-label="Claim inspection" hidden={compact && !open}>
      <header className="insp-bar">
        {compact && (
          <button type="button" className="btn" onClick={onClose}>
            ← Document
          </button>
        )}
        <p className="insp-pos">
          {position > 0 ? `Claim ${position} of ${total}` : `${total} in view`} <span>· {queueLabel}</span>
        </p>
        <div className="stepper">
          <button type="button" className="btn btn-icon" aria-label="Previous claim" aria-keyshortcuts="k" onClick={() => onStep(-1)}>
            ‹
          </button>
          <button type="button" className="btn btn-icon" aria-label="Next claim" aria-keyshortcuts="j" onClick={() => onStep(1)}>
            ›
          </button>
        </div>
      </header>

      <div className={`insp-body ${cls}`} key={claim.claim_id}>
        <section className="claim-head">
          <p className="kicker">
            <code>{claim.claim_id}</code>
            <span>{claim.checkable ? `${humanType(claim.claim_type)} claim` : `Not checkable · ${humanExcluded(claim.excluded_reason ?? "prediction")}`}</span>
            {result?.conflict_flag && <span className="chip">Conflicting evidence</span>}
          </p>
          <h2 className="verdict-line" tabIndex={-1} ref={headingRef}>
            <Glyph verdict={verdict} size={28} />
            <span>{VERDICT_LABEL[verdict]}</span>
          </h2>
          {CLAIM_WARNINGS[claim.claim_id] !== undefined && <p className="claim-warning">{CLAIM_WARNINGS[claim.claim_id]}</p>}
          <blockquote className="claim-quote">
            {verdict === "PARTIALLY_SUPPORTED"
              ? claimParts(claim, result).map((p, i) => (p.state === null ? p.text : <span key={i} className={`part part-${p.state}`}>{p.text}</span>))
              : claim.original_text}
          </blockquote>
          <p className="claim-loc">
            In the document · {locationLabel(claim.locator, output.document)} · {charRange(claim.locator)}
          </p>
        </section>

        <Hero output={output} view={view} />

        {groups.primary.length > 0 && (
          <section className="ev-section" aria-labelledby="ev-primary">
            <h3 id="ev-primary" className="cap">
              Evidence <span className="count">{groups.primary.length}</span>
            </h3>
            <ul className="slips">
              {groups.primary.map((v) => (
                <Slip key={v.relationship.relationship_id} v={v} claim={claim} output={output} verdict={verdict} onOpenSource={onOpenSource} />
              ))}
            </ul>
          </section>
        )}

        {groups.related.length > 0 && (
          <section className="ev-section" aria-labelledby="ev-related">
            <h3 id="ev-related" className="cap">
              Also retrieved — related, but not support <span className="count">{groups.related.length}</span>
            </h3>
            <ul className="slips">
              {groups.related.map((v) => (
                <Slip key={v.relationship.relationship_id} v={v} claim={claim} output={output} verdict={verdict} onOpenSource={onOpenSource} />
              ))}
            </ul>
          </section>
        )}

        {explanation !== null && !(verdict === "UNSUPPORTED" && explanation.body === emptyEvidenceBody(explanation)) && (
          <details className="why" open>
            <summary>Why this verdict</summary>
            <p>{explanation.body}</p>
            <p className="why-foot">Advisory text generated from the evidence and checks above. It is not evidence.</p>
          </details>
        )}
      </div>
    </aside>
  );
}

/** The decisive fact, shaped by the verdict: a comparison, a gap, an absence, or an exclusion. */
function Hero({ output, view }: { output: RunOutput; view: ClaimView }) {
  const { claim, result, verdict, rels, explanation } = view;

  if (verdict === "NOT_CHECKABLE") {
    return (
      <section className="hero hero-note" aria-label="Why this claim was not checked">
        <p>
          Excluded before verification as a {humanExcluded(claim.excluded_reason ?? "prediction")}. No evidence was retrieved and nothing was
          decided about whether it is true.
        </p>
      </section>
    );
  }

  if (verdict === "UNSUPPORTED") {
    return (
      <section className="hero hero-empty" aria-label="Evidence search outcome">
        <Glyph verdict="UNSUPPORTED" size={34} />
        <div>
          <p className="empty-statement">{emptyEvidenceBody(explanation)}</p>
          <p className="muted">Searched: {output.sources.map((s) => s.document.display_name).join(", ")}</p>
        </div>
      </section>
    );
  }

  const cmp = keyComparison(claim, result);
  if (cmp !== null) {
    return (
      <section className="hero compare" data-kind={cmp.kind} aria-label="Decisive comparison">
        <div className="cmp-side cmp-doc">
          <span className="cmp-cap">The document says</span>
          <span className="cmp-n">{cmp.claimed}</span>
        </div>
        <span className="cmp-neq" aria-hidden="true">
          ≠
        </span>
        <div className="cmp-side cmp-src">
          <span className="cmp-cap">The source says</span>
          <span className="cmp-n">{cmp.reported}</span>
        </div>
        <p className="cmp-foot">
          <strong>{cmp.basisLabel}</strong> · {cmp.checkLabel}: {cmp.detail}
        </p>
      </section>
    );
  }

  if (verdict === "CONTRADICTED") {
    // With a conflict, the decisive check is already the first evidence slip's lead line;
    // the useful new fact here is that support exists too and is shown, not averaged away.
    if (result?.conflict_flag) {
      return (
        <section className="hero hero-note" aria-label="Conflicting evidence">
          <p>
            <span className="cap">Evidence conflicts</span>
            <br />A supporting passage and a contradicting passage both exist. Contradiction takes precedence; both are shown below, never averaged.
          </p>
        </section>
      );
    }
    const line = decisiveCheck(result);
    return line === null ? null : (
      <section className="hero hero-note" aria-label="Decisive check">
        <p>
          <span className="cap">Decisive check · {line.label}</span>
          <br />
          {line.summary}
        </p>
      </section>
    );
  }

  if (verdict === "PARTIALLY_SUPPORTED") {
    return (
      <section className="hero hero-note" aria-label="What the evidence covers">
        <p className="legend">
          <span className="part part-covered">Covered by the evidence</span>
          <span className="part part-uncovered">Not covered — remains unverified</span>
        </p>
      </section>
    );
  }

  if (verdict === "INSUFFICIENT") {
    const reasons = insufficientReasons(rels);
    return (
      <section className="hero hero-note" aria-label="Why the evidence falls short">
        <p>
          <span className="cap">Why the evidence falls short</span>
          <br />
          {reasons.length > 0 ? reasons.join("; ") : "Related passages exist, but none establishes the claim."}
        </p>
      </section>
    );
  }

  return null;
}

/** One cited passage: verbatim quote, where it lives, the checks that ran on it, and its provenance. */
function Slip({
  v,
  claim,
  output,
  verdict,
  onOpenSource,
}: {
  v: EvidenceView;
  claim: Claim;
  output: RunOutput;
  verdict: Verdict;
  onOpenSource: (sourceId: string, spanId: string) => void;
}) {
  const { relationship: rel, span, verbatim } = v;
  const source = output.sources.find((s) => s.source_id === span.source_id);
  const names = sourceNames(source, span.source_title);

  if (!verbatim) {
    return (
      <li className="slip slip-error">
        <p>
          <strong>Provenance could not be verified for this passage.</strong> It no longer matches the source text at its recorded
          location, so it is not shown as evidence.
        </p>
        <p className="slip-foot">
          {names.file} · {charRange(span.locator)}
          {span.provenance_error !== null && ` · ${span.provenance_error.code}`}
        </p>
      </li>
    );
  }

  const related = rel.relationship_type === "related_insufficient";
  const segs = segmentQuote(span.quote, quoteNeedles(claim, rel));
  const { fired, skipped } = checkLines(rel);
  // For an INSUFFICIENT claim the hero already states why the evidence falls short.
  const reason = verdict === "INSUFFICIENT" ? null : nearMissReason(rel, verdict);
  const glyphVerdict: Verdict =
    rel.relationship_type === "contradicts"
      ? "CONTRADICTED"
      : rel.relationship_type === "supports"
        ? "SUPPORTED"
        : rel.relationship_type === "partially_supports"
          ? "PARTIALLY_SUPPORTED"
          : "INSUFFICIENT";

  return (
    <li className={`slip rel-${rel.relationship_type}${related ? " is-related" : ""}`}>
      <header className="slip-head">
        <span className="rel-tag">
          <Glyph verdict={glyphVerdict} size={14} />
          {humanRelationship(rel.relationship_type)}
        </span>
        <span className="slip-src">
          <strong>{names.file}</strong>
          {names.title !== null && <span> · {names.title}</span>}
          <span className="slip-where"> › {locationLabel(span.locator, source?.document)}</span>
        </span>
      </header>

      <blockquote className="slip-quote">
        {segs.map((s, i) =>
          s.cls !== null ? (
            <mark key={i} className={`mk ${s.cls}`}>
              {s.text}
            </mark>
          ) : (
            <span key={i}>{s.text}</span>
          ),
        )}
      </blockquote>

      {reason !== null && (
        <p className="slip-reason">
          <span className="cap">Near miss</span> {reason}
        </p>
      )}

      {fired.length > 0 && (
        <ul className="checks">
          {fired.map((c, i) => (
            <li key={i} className={`check res-${c.result}${c.decisive ? " is-decisive" : ""}`}>
              <span className="check-sym" aria-hidden="true">
                {c.symbol}
              </span>
              <span className="check-label">{c.label}</span>
              <span className="check-sum">{c.summary}</span>
              {c.decisive && <span className="check-dec">decisive</span>}
            </li>
          ))}
        </ul>
      )}
      {skipped.length > 0 && (
        <details className="skipped">
          <summary>
            {skipped.length} {skipped.length === 1 ? "check" : "checks"} with nothing to compare
          </summary>
          <ul>
            {skipped.map((c, i) => (
              <li key={i}>{c.label}</li>
            ))}
          </ul>
        </details>
      )}

      <footer className="slip-foot">
        <span className="basis">{relationshipBasisLabel(rel)}</span>
        <span className="prov">
          Verbatim · {charRange(span.locator)} · <code>{span.quote_hash.replace("sha256:", "").slice(0, 12)}…</code>
        </span>
        <button type="button" className="link-btn" onClick={() => onOpenSource(span.source_id, span.evidence_id)}>
          View in source
        </button>
      </footer>
    </li>
  );
}
