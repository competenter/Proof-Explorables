import { useRef, useState } from "react";
import { Glyph, RegistrationMark } from "../../ui/Glyph.js";
import { runExperiment, type Experiment as Result } from "../core/run-experiment.js";
import type { Card } from "../core/scenario.js";
import { case1 } from "../scenarios/case1.js";
import { CONCLUSION, engineBasis, ENGINE_WORD, EXPERIMENTS, LIMITS, PREDICTIONS, reading, weakNote, type Experiment } from "./text.js";

type Prediction = (typeof PREDICTIONS)[number] | "";
type Status = { kind: "idle" } | { kind: "running" } | { kind: "done"; result: Result } | { kind: "error" };

const card = (id: string) => case1.cards.find((c) => c.id === id)!;
const lab = case1.cards.filter((c) => c.id === "S" || c.extends === "S");
const others = case1.cards.filter((c) => !lab.includes(c));

export function App() {
  const [selected, setSelected] = useState<string[]>([]);
  const [prediction, setPrediction] = useState<Prediction>("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [experiment, setExperiment] = useState<{ item: Experiment; changed: boolean } | null>(null);
  // Only the latest request may show its result.
  const request = useRef(0);

  function select(ids: string[]) {
    request.current++;
    setSelected(case1.cards.map((c) => c.id).filter((id) => ids.includes(id)));
    setStatus({ kind: "idle" });
  }

  async function test(ids: string[] = selected) {
    const mine = ++request.current;
    setStatus({ kind: "running" });
    try {
      const result = await runExperiment(case1, ids);
      if (mine === request.current) setStatus({ kind: "done", result });
    } catch (error) {
      console.error(error);
      if (mine === request.current) setStatus({ kind: "error" });
    }
  }

  function manual(ids: string[]) {
    setExperiment(null);
    select(ids);
  }

  function start(item: Experiment) {
    setExperiment({ item, changed: false });
    setPrediction("");
    select(item.before);
    void test(item.before);
  }

  function change(item: Experiment) {
    setExperiment({ item, changed: true });
    setPrediction("");
    select(item.after);
  }

  const result = status.kind === "done" ? status.result : null;
  const toggle = (id: string) => manual(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);
  const chooseLab = (id: string) => manual([...selected.filter((s) => !lab.some((c) => c.id === s)), ...(id ? [id] : [])]);

  return (
    <main className="ex">
      <header className="ex-head">
        <p className="cap ex-brand">
          <RegistrationMark size={18} /> Proof explorable
        </p>
        <h1>Does the evidence actually support the claim?</h1>
        <p>
          Put evidence on the table, guess what it shows, then test it. Change one card at a time and watch what moves.
        </p>
        <p className="ex-fiction">
          Everything here is invented: the roof tile, the sources and every result. Nothing on this page is about a real
          product.
        </p>
      </header>

      <section className="ex-sheet" aria-labelledby="claim-h">
        <h2 id="claim-h" className="cap">The claim</h2>
        <p className="ex-claim">“{case1.claim}”</p>
        <ol className="ex-parts">
          {case1.parts.map((text, i) => {
            const part = result?.parts[i];
            return (
              <li key={text} data-testid={`part-${i + 1}`}>
                <span className="ex-part-text">
                  <strong>Part {i + 1}.</strong> {text}
                </span>
                {part && result!.conclusion !== "NO_SELECTION" && (
                  <span className="ex-part-status">
                    {part.contradictedBy.length > 0 && `Contradicted by: ${names(part.contradictedBy)}. `}
                    {part.establishedBy.length > 0 ? `Shown by: ${names(part.establishedBy)}.` : "Not shown."}
                    {part.weakOnly && <em className="ex-tag ex-tag-weak">Rests only on a weak source</em>}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </section>

      <section aria-labelledby="try-h">
        <h2 id="try-h" className="cap">Try a change</h2>
        <div className="ex-row">
          {EXPERIMENTS.map((item) => (
            <button
              key={item.name}
              type="button"
              className="btn"
              aria-pressed={experiment?.item === item}
              onClick={() => start(item)}
            >
              {item.name}
            </button>
          ))}
          <button type="button" className="btn" onClick={() => { setPrediction(""); manual([]); }}>
            Clear the table
          </button>
        </div>
        {experiment && (
          <p className="ex-step">
            {experiment.changed ? (
              "The change is made. Predict the result, then test."
            ) : (
              <>
                Look at the starting result below, then{" "}
                <button type="button" className="btn btn-solid" onClick={() => change(experiment.item)}>
                  {experiment.item.change}
                </button>
              </>
            )}
          </p>
        )}
      </section>

      <section aria-labelledby="ev-h">
        <h2 id="ev-h" className="cap">The evidence</h2>
        <fieldset className="ex-lab">
          <legend>One lab, two ways of quoting it (they are one source, so pick at most one)</legend>
          <label className="ex-none">
            <input type="radio" name="lab" checked={!lab.some((c) => selected.includes(c.id))} onChange={() => chooseLab("")} />
            Leave the lab out
          </label>
          <div className="ex-cards">
            {lab.map((c) => (
              <Evidence key={c.id} card={c} type="radio" checked={selected.includes(c.id)} revealed={result?.selected.includes(c.id) ?? false} onChange={() => chooseLab(c.id)} />
            ))}
          </div>
        </fieldset>
        <div className="ex-cards">
          {others.map((c) => (
            <Evidence key={c.id} card={c} type="checkbox" checked={selected.includes(c.id)} revealed={result?.selected.includes(c.id) ?? false} onChange={() => toggle(c.id)} />
          ))}
        </div>
      </section>

      <section className="ex-sheet" aria-labelledby="result-h">
        <h2 id="result-h" className="cap">The result</h2>
        {selected.length === 0 ? (
          <div data-testid="empty">
            <p className="ex-verdict ex-neutral">No evidence selected</p>
            <p>That says nothing about whether the claim is true or false. Put a card on the table to test it.</p>
          </div>
        ) : (
          <>
            <fieldset className="ex-predict">
              <legend>Your prediction (optional)</legend>
              {PREDICTIONS.map((p) => (
                <label key={p}>
                  <input type="radio" name="prediction" checked={prediction === p} disabled={status.kind !== "idle"} onChange={() => setPrediction(p)} />
                  {CONCLUSION[p].word}
                </label>
              ))}
            </fieldset>
            <button type="button" className="btn btn-solid" disabled={status.kind === "running"} onClick={() => void test()}>
              Test the evidence
            </button>
          </>
        )}
        <div role="status" aria-live="polite">
          {status.kind === "running" && <p>Checking…</p>}
          {status.kind === "error" && (
            <p className="ex-note ex-fault">
              The checker could not run this selection, so there is no result. Nothing about the claim should be read into
              that.
            </p>
          )}
          {result && result.conclusion !== "NO_SELECTION" && <Outcome result={result} prediction={prediction} />}
        </div>
      </section>

      <section aria-labelledby="limits-h">
        <h2 id="limits-h" className="cap">What this checker cannot do</h2>
        <ul className="ex-limits">
          {LIMITS.map((l) => (
            <li key={l.title}>
              <h3>{l.title}</h3>
              <p>{l.body}</p>
            </li>
          ))}
        </ul>
        <p>
          It also cannot add up two half-proofs (this page does that step itself), and it does not judge how reliable a
          source is.
        </p>
      </section>
    </main>
  );
}

const names = (ids: string[]) => ids.map((id) => card(id).title).join(", ");

function Evidence(props: { card: Card; type: "radio" | "checkbox"; checked: boolean; revealed: boolean; onChange: () => void }) {
  const { card: c, type, checked, revealed, onChange } = props;
  return (
    <article className={`ex-card${checked ? " is-on" : ""}${c.role === "faulty" ? " is-faulty" : ""}`} data-card={c.id}>
      <label className="ex-card-head">
        <input type={type} name={type === "radio" ? "lab" : c.id} checked={checked} onChange={onChange} />
        <span>
          <strong>{c.title}</strong>
          <span className="muted">{c.sourceName} (fictional)</span>
        </span>
      </label>
      {c.role === "weak" && <p className="ex-tag ex-tag-weak">Weak source</p>}
      {c.role === "faulty" && <p className="ex-tag ex-tag-fault">Deliberately faulty example</p>}
      <blockquote>{c.sentence}</blockquote>
      <p className="ex-context">{c.context}</p>
      {revealed && (
        <p className="ex-reading">
          <strong>{reading(c)}</strong> {c.note}
        </p>
      )}
    </article>
  );
}

function Outcome({ result, prediction }: { result: Result; prediction: Prediction }) {
  const conclusion = result.conclusion as Exclude<Result["conclusion"], "NO_SELECTION">;
  const shown = CONCLUSION[conclusion];
  const weak = weakNote(result, (id) => card(id).title);
  const faulty = result.faults.map(card);
  const engine = result.engine.status === "verdict" ? result.engine.verdict : "unavailable";

  return (
    <div data-testid="outcome" data-conclusion={result.conclusion} data-engine={engine} data-combined={result.combination.length > 0}>
      <p className="cap">This page’s conclusion</p>
      <p className={`ex-verdict ${shown.tone}`}>
        <Glyph verdict={shown.verdict} size={26} />
        {shown.word}
        {result.disagreement && " — the sources disagree"}
      </p>
      {prediction && (
        <p>{prediction === result.conclusion ? "Your prediction matches." : `You predicted “${CONCLUSION[prediction].word}”. What made the difference?`}</p>
      )}
      {weak && (
        <p className="ex-note ex-weak">
          <strong>Weak evidence:</strong> {weak}
        </p>
      )}
      {result.combination.length > 0 && (
        <div className="ex-note ex-combined">
          {/* Only when no single card covers the claim: otherwise the engine needs no combining. */}
          {result.composed && (
            <p>
              {/* With the faulty card selected the engine does return a verdict, so it did not fail. */}
              {engine === "unavailable" && <strong>PROOF’s engine cannot handle this combination itself. </strong>}
              This page added an extra step that
              combines {result.combination.map((id) => `“${card(id).title}” (part ${card(id).covers.map((p) => p + 1).join(" and ")})`).join(" with ")}.
            </p>
          )}
          <p>
            The limit still applies: the lab says {card("X").addedLimit!.phrase}. The moss half rests on the inspection
            record{result.parts[1]!.establishedBy.includes("W") ? " (and a weak review)" : ""}.
          </p>
        </div>
      )}
      <div className="ex-engine">
        <p>
          {engine === "unavailable" ? (
            <>
              <strong>PROOF’s engine:</strong> no verdict. It fails with an internal error when two partial cards cover
              the whole claim.
            </>
          ) : (
            <>
              <strong>PROOF’s engine on its own says:</strong> {ENGINE_WORD[engine]}.
              <span className="ex-basis">{engineBasis(engine)}</span>
            </>
          )}
        </p>
        {faulty.map((c) => (
          <div key={c.id} className="ex-note ex-fault">
            <p>
              <strong>Faulty result:</strong> the engine’s “contradicted”{" "}
              {result.parts.some((p) => p.contradictedBy.length > 0) ? "also counts" : "comes from"} the {c.title.toLowerCase()}, which is not evidence about this claim.
              This page leaves it out.
            </p>
            <details>
              <summary>Why is it wrong?</summary>
              <p>{c.fault}</p>
            </details>
          </div>
        ))}
      </div>
    </div>
  );
}
