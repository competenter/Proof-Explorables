// The sheet: one pane that shows a document. Either the audited document, with every
// claim marked in place by its verdict, or one source document with the selected claim's
// cited passages marked. Same component, same typography — two authorities, one reading surface.

import { useEffect, useMemo, useRef } from "react";
import type { RunOutput } from "../application/index.js";
import type { Claim, Verdict } from "../core/domain/index.js";
import { AUDIT_LIMITS, LIMITS_TITLE } from "./disclosures.js";
import { Glyph } from "./Glyph.js";
import {
  VERDICT_CLASS,
  VERDICT_LABEL,
  claimMarks,
  claimVerdict,
  documentLines,
  isAttention,
  sourceNames,
  spanMarks,
  type EvidenceView,
} from "./present.js";

interface DocumentPaneProps {
  output: RunOutput;
  /** the selected claim's evidence — source marks are drawn from these */
  views: EvidenceView[];
  activeId: string | null;
  /** false while the selection is only the default: then the page stays at the top */
  follow: boolean;
  filter: Verdict | null;
  source: { sourceId: string; spanId: string } | null;
  compact: boolean;
  onSelect: (id: string) => void;
  onCloseSource: () => void;
  onShowEvidence: () => void;
}

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function DocumentPane({ output, views, activeId, follow, filter, source, compact, onSelect, onCloseSource, onShowEvidence }: DocumentPaneProps) {
  const src = source === null ? undefined : output.sources.find((s) => s.source_id === source.sourceId);
  const doc = src?.document ?? output.document;
  const scrollRef = useRef<HTMLDivElement>(null);

  const marks = useMemo(
    () => (src === undefined ? claimMarks(output.claims, output.results) : spanMarks(views, src.source_id)),
    [output, src, views],
  );
  const lines = useMemo(() => documentLines(doc, marks), [doc, marks]);
  const claimById = useMemo(() => new Map(output.claims.map((c) => [c.claim_id, c])), [output.claims]);

  // Bring the selected claim (or the opened passage) into view — only if it is not already.
  useEffect(() => {
    const pane = scrollRef.current;
    if (pane === null || (src === undefined && !follow)) return;
    const target = pane.querySelector<HTMLElement>(src === undefined ? `[data-claim-id="${activeId}"]` : '[data-active="true"]');
    if (target === null) return;
    const p = pane.getBoundingClientRect();
    const r = target.getBoundingClientRect();
    if (r.top < p.top + 24 || r.bottom > p.bottom - 24) {
      target.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }
  }, [activeId, follow, src, lines]);

  const names = sourceNames(src, doc.display_name);

  return (
    <section className="paper-pane" aria-label={src === undefined ? "Audited document" : `Source ${names.file}`}>
      <header className="paper-head">
        <div className="paper-title">
          <p className="eyebrow">{src === undefined ? "Audited document" : "Source document"}</p>
          <h2>{doc.display_name}</h2>
          <p className="paper-sub">
            {src === undefined
              ? `Checked against ${output.sources.length} ${output.sources.length === 1 ? "source" : "sources"}`
              : names.title ?? "Passages cited for the selected claim are marked"}
          </p>
        </div>
        {src !== undefined && (
          <div className="paper-actions">
            <button type="button" className="btn" onClick={onCloseSource}>
              ← Back to document
            </button>
            {compact && (
              <button type="button" className="btn" onClick={onShowEvidence}>
                Evidence
              </button>
            )}
          </div>
        )}
      </header>

      <div className="paper-scroll" ref={scrollRef}>
        {src === undefined && (
          <section className="limits" aria-labelledby="limits-h">
            <h3 id="limits-h">{LIMITS_TITLE}</h3>
            <ul>
              {AUDIT_LIMITS.map((l) => (
                <li key={l.title}>
                  <strong>{l.title}.</strong> {l.body}
                </li>
              ))}
            </ul>
          </section>
        )}
        <article className={`sheet ${src === undefined ? "is-audited" : "is-source"}`}>
          <i className="crop tl" aria-hidden="true" />
          <i className="crop tr" aria-hidden="true" />
          <i className="crop bl" aria-hidden="true" />
          <i className="crop br" aria-hidden="true" />
          {lines.map((line) => (
            <p key={line.start} className={`doc-line${line.heading !== null ? ` doc-h${line.heading}` : ""}`}>
              {line.segments.map((seg) => {
                const id = seg.markIds[0];
                if (id === undefined) return seg.text;
                if (src !== undefined) {
                  const active = source?.spanId === id;
                  const kind = marks.find((m) => m.id === id)?.kind ?? "";
                  return (
                    <mark key={seg.start} className={`span-mark ${kind}`} data-active={active || undefined}>
                      <span className="sr-only">Cited passage: </span>
                      {seg.text}
                    </mark>
                  );
                }
                const claim = claimById.get(id) as Claim;
                return (
                  <ClaimMark
                    key={seg.start}
                    claim={claim}
                    verdict={claimVerdict(claim, output.results)}
                    text={seg.text}
                    first={seg.start === claim.locator.char_start}
                    hang={seg.start === line.start}
                    selected={id === activeId}
                    dim={filter !== null && claimVerdict(claim, output.results) !== filter}
                    onSelect={onSelect}
                  />
                );
              })}
            </p>
          ))}
        </article>
      </div>
    </section>
  );
}

interface ClaimMarkProps {
  claim: Claim;
  verdict: Verdict;
  text: string;
  /** first fragment of the claim — carries the glyph */
  first: boolean;
  /** the claim starts its line — its glyph and verdict word hang in the margin */
  hang: boolean;
  selected: boolean;
  dim: boolean;
  onSelect: (id: string) => void;
}

function ClaimMark({ claim, verdict, text, first, hang, selected, dim, onSelect }: ClaimMarkProps) {
  const cls = [
    "claim",
    VERDICT_CLASS[verdict],
    isAttention(verdict) ? "is-attention" : "",
    selected ? "is-selected" : "",
    dim ? "is-dim" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <a
      href={`?claim=${encodeURIComponent(claim.claim_id)}`}
      className={cls}
      data-claim-id={claim.claim_id}
      aria-current={selected ? "true" : undefined}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // let the browser open a new tab
        e.preventDefault();
        onSelect(claim.claim_id);
      }}
    >
      {first && (
        <span className={`claim-flag${hang ? " is-hang" : ""}`} aria-hidden="true">
          <span className="claim-tag">{VERDICT_LABEL[verdict]}</span>
          <Glyph verdict={verdict} size={15} />
        </span>
      )}
      <span className="sr-only">{VERDICT_LABEL[verdict]}: </span>
      {text}
    </a>
  );
}
