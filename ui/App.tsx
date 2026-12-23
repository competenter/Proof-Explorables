// Proof — evidence-review workspace.
// Pure projection of the pipeline's structured output (served by /api/fixture, which
// executes the real verification pipeline). No verdicts, counts, values or explanations
// are hardcoded here; presentation helpers live in present.ts.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Verdict } from "../core/domain/index.js";
import { FICTION_NOTICE, PREPARED_NOTICE } from "./disclosures.js";
import { DocumentPane } from "./DocumentPane.js";
import { RegistrationMark } from "./Glyph.js";
import { Inspector, buildClaimView } from "./Inspector.js";
import { Masthead } from "./Masthead.js";
import { claimVerdict, defaultSelection, keptSelection, reviewOrder, stepClaim, VERDICT_LABEL, type RunFailure } from "./present.js";
import { PRECOMPUTED, useRun, type RunResponse } from "./useRun.js";

const COMPACT_QUERY = "(max-width: 859px)";
const urlClaim = () => new URLSearchParams(window.location.search).get("claim");

/** Below this width the inspector becomes a full-screen sheet over the document. */
function useCompact(): boolean {
  const [compact, setCompact] = useState(() => window.matchMedia(COMPACT_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(COMPACT_QUERY);
    const sync = () => setCompact(mq.matches);
    mq.addEventListener("change", sync);
    sync();
    return () => mq.removeEventListener("change", sync);
  }, []);
  return compact;
}

export function App() {
  const { data, busy, failure, run } = useRun();
  if (data === null) return <Standby failure={failure} busy={busy} onRetry={run} />;
  return <Workspace data={data} busy={busy} failure={failure} onRerun={run} />;
}

/** Nothing has loaded yet: either the pipeline is genuinely running, or it could not be reached. */
function Standby({ failure, busy, onRetry }: { failure: RunFailure | null; busy: boolean; onRetry: () => void }) {
  return (
    <main className="standby" aria-live="polite">
      <RegistrationMark size={44} />
      <h1>Proof</h1>
      {failure !== null ? (
        <>
          <h2>
            {PRECOMPUTED
              ? "Proof can’t load its audit results"
              : failure.kind === "unreachable"
                ? "Proof can’t reach its verification service"
                : "The verification run failed"}
          </h2>
          <p>{failure.message}</p>
          <button type="button" className="btn btn-solid" onClick={onRetry} disabled={busy}>
            {busy ? "Trying…" : "Try again"}
          </button>
        </>
      ) : (
        <p>{PRECOMPUTED ? "Loading precomputed results…" : "Running the verification pipeline…"}</p>
      )}
    </main>
  );
}

function Workspace({ data, busy, failure, onRerun }: { data: RunResponse; busy: boolean; failure: RunFailure | null; onRerun: () => void }) {
  const { output } = data;
  const compact = useCompact();
  const [selectedId, setSelectedId] = useState<string | null>(urlClaim);
  const [filter, setFilter] = useState<Verdict | null>(null);
  const [source, setSource] = useState<{ sourceId: string; spanId: string } | null>(null);
  const [sheetOpen, setSheetOpen] = useState(() => urlClaim() !== null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const sheetWasOpen = useRef(false);

  // A stale or unknown ?claim= falls back to the worst-first default; on a phone, to the document.
  const activeId =
    keptSelection(output.claims, selectedId) ?? (compact ? null : defaultSelection(output.claims, output.results));
  const view = useMemo(() => {
    const claim = output.claims.find((c) => c.claim_id === activeId);
    return claim === undefined ? null : buildClaimView(output, claim);
  }, [output, activeId]);

  const queue = useMemo(() => {
    const all = reviewOrder(output.claims, output.results);
    return filter === null ? all : all.filter((c) => claimVerdict(c, output.results) === filter);
  }, [output, filter]);
  const position = queue.findIndex((c) => c.claim_id === activeId) + 1;

  const select = useCallback((id: string) => {
    setSelectedId(id);
    setSource(null);
    setSheetOpen(true);
    try {
      window.history.replaceState(null, "", `?claim=${encodeURIComponent(id)}`);
    } catch {
      // The URL is a convenience, never a requirement.
    }
  }, []);
  const step = useCallback(
    (delta: 1 | -1) => {
      const next = stepClaim(queue, activeId, delta);
      if (next !== null) select(next);
    },
    [queue, activeId, select],
  );
  const openSource = useCallback(
    (sourceId: string, spanId: string) => {
      setSource({ sourceId, spanId });
      if (compact) setSheetOpen(false);
    },
    [compact],
  );

  // j / k step through the review queue; Esc steps back out (source → document → sheet closed).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t !== null && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.key === "j") step(1);
      else if (e.key === "k") step(-1);
      else if (e.key === "Escape") {
        if (source !== null) setSource(null);
        else if (compact) setSheetOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, source, compact]);

  // The sheet is modal on a phone: the layers behind it leave the tab order while it is open,
  // focus moves into it, and returns to the claim that opened it.
  const sheetShown = compact && sheetOpen && view !== null;
  useEffect(() => {
    document.querySelectorAll<HTMLElement>(".mast, .notice, .paper-pane").forEach((el) => {
      el.inert = sheetShown;
    });
    if (sheetShown) headingRef.current?.focus();
    else if (sheetWasOpen.current) document.querySelector<HTMLElement>(`[data-claim-id="${activeId}"]`)?.focus();
    sheetWasOpen.current = sheetShown;
  }, [sheetShown, activeId]);

  const queueLabel = filter === null ? "worst first" : `${VERDICT_LABEL[filter]} only`;
  const announcement = busy
    ? "Running the verification pipeline."
    : view === null
      ? ""
      : `Claim ${view.claim.claim_id}: ${VERDICT_LABEL[view.verdict]}. ${view.claim.original_text}`;

  return (
    <div className="app" aria-busy={busy}>
      <Masthead
        output={output}
        problems={data.expectations_problems}
        filter={filter}
        onFilter={(v) => setFilter((f) => (f === v ? null : v))}
        busy={busy}
        onRerun={onRerun}
        precomputed={PRECOMPUTED}
      />
      <aside className="notice" aria-label="About this example">
        <p>
          <strong>{FICTION_NOTICE}</strong> {PREPARED_NOTICE}
        </p>
      </aside>
      <main className={`workspace${busy ? " is-busy" : ""}`}>
        <DocumentPane
          output={output}
          views={view?.views ?? []}
          activeId={activeId}
          follow={selectedId !== null}
          filter={filter}
          source={source}
          compact={compact}
          onSelect={select}
          onCloseSource={() => setSource(null)}
          onShowEvidence={() => setSheetOpen(true)}
        />
        <Inspector
          output={output}
          view={view}
          position={position}
          total={queue.length}
          queueLabel={queueLabel}
          compact={compact}
          open={sheetOpen}
          headingRef={headingRef}
          onStep={step}
          onClose={() => setSheetOpen(false)}
          onOpenSource={openSource}
        />
      </main>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      {failure !== null && (
        <div role="alert" className="banner">
          <strong>Re-run failed.</strong> {failure.message} The results on screen are from the previous successful run and may be out of date.{" "}
          <button type="button" className="btn" onClick={onRerun} disabled={busy}>
            Try again
          </button>
        </div>
      )}
    </div>
  );
}
