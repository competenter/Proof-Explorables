// Masthead: identity, the verdict ribbon (a real filter, not a legend), and run controls.
// Every number comes from the pipeline's own counts; nothing is recomputed here.

import type { RunOutput } from "../application/index.js";
import type { Ribbon, Verdict } from "../core/domain/index.js";
import { Glyph, RegistrationMark } from "./Glyph.js";
import { VERDICT_CLASS, VERDICT_GROUP_ORDER, VERDICT_LABEL } from "./present.js";

const COUNT_KEY: Record<Verdict, keyof Ribbon> = {
  SUPPORTED: "supported",
  PARTIALLY_SUPPORTED: "partially_supported",
  CONTRADICTED: "contradicted",
  INSUFFICIENT: "insufficient",
  UNSUPPORTED: "unsupported",
  NOT_CHECKABLE: "not_checkable",
};

interface MastheadProps {
  output: RunOutput;
  problems: string[] | null;
  filter: Verdict | null;
  onFilter: (v: Verdict) => void;
  busy: boolean;
  onRerun: () => void;
  /** Static build: the results were computed at build time and cannot be re-run here. */
  precomputed: boolean;
}

export function Masthead({ output, problems, filter, onFilter, busy, onRerun, precomputed }: MastheadProps) {
  const { counts } = output;
  return (
    <header className="mast">
      <div className="mast-top">
        <div className="brand">
          <RegistrationMark />
          <h1>Proof</h1>
          <p className="strap">Each claim, checked against the exact passage that supports or contradicts it.</p>
        </div>
        <div className="mast-actions">
          <RunDetails output={output} problems={problems} precomputed={precomputed} />
          {precomputed ? (
            <p className="precomputed">Precomputed results, not a live run</p>
          ) : (
            <button type="button" className="btn btn-solid" onClick={onRerun} disabled={busy}>
              {busy ? "Running…" : "Re-run audit"}
            </button>
          )}
        </div>
      </div>

      <div className="ribbon" role="group" aria-label={`Verdict ribbon, ${counts.total} claims. Choose a verdict to focus its claims.`}>
        <p className="ribbon-total">
          <strong>{counts.total}</strong> claims
        </p>
        {VERDICT_GROUP_ORDER.map((v) => {
          const n = counts[COUNT_KEY[v]];
          return (
            <button
              key={v}
              type="button"
              className={`rib ${VERDICT_CLASS[v]}`}
              aria-pressed={filter === v}
              disabled={n === 0}
              onClick={() => onFilter(v)}
            >
              <span className="rib-n">{n}</span>
              <span className="rib-l">
                <Glyph verdict={v} size={14} />
                {VERDICT_LABEL[v]}
              </span>
            </button>
          );
        })}
      </div>
    </header>
  );
}

/** The audit trail of this run: inputs, stages, timing, and the frozen-fixture regression check. */
function RunDetails({ output, problems, precomputed }: { output: RunOutput; problems: string[] | null; precomputed: boolean }) {
  const ms = Date.parse(output.finished_at) - Date.parse(output.started_at);
  const hash = (h: string) => h.slice(0, 12);
  return (
    <details
      className="run-details"
      onKeyDown={(e) => {
        if (e.key === "Escape") e.currentTarget.open = false;
      }}
    >
      <summary>Run details</summary>
      <div className="run-pop">
        <dl>
          <dt>Document</dt>
          <dd>
            {output.document.display_name} <code>{hash(output.document.content_hash)}</code>
          </dd>
          <dt>Sources</dt>
          <dd>
            <ul>
              {output.sources.map((s) => (
                <li key={s.source_id}>
                  {s.document.display_name} <code>{hash(s.document.content_hash)}</code>
                </li>
              ))}
            </ul>
          </dd>
          <dt>Pipeline</dt>
          <dd>
            <ul>
              {output.stage_status.map((st) => (
                <li key={st.stage}>
                  {st.stage.replaceAll("_", " ")} — <span className={st.status === "ok" ? "ok" : "bad"}>{st.status}</span>
                  {st.note ? <span className="muted"> · {st.note}</span> : null}
                </li>
              ))}
            </ul>
          </dd>
          <dt>Claims discarded</dt>
          <dd>{output.discarded_claims.length}</dd>
          <dt>{precomputed ? "Computed at build" : "Finished"}</dt>
          <dd>
            <time dateTime={output.finished_at}>
              {precomputed ? new Date(output.finished_at).toLocaleString() : new Date(output.finished_at).toLocaleTimeString()}
            </time>{" "}
            · {ms} ms
          </dd>
          <dt>Run</dt>
          <dd>
            <code>{output.run_id.replace(/^runs\//, "")}</code>
          </dd>
          <dt>Frozen expectations</dt>
          <dd>
            {problems === null ? "not checked" : problems.length === 0 ? <span className="ok">matched</span> : <span className="bad">mismatch — {problems.join("; ")}</span>}
          </dd>
        </dl>
      </div>
    </details>
  );
}
