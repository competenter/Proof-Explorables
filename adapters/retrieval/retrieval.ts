// Retrieval. Candidates only; rank never enters downstream
// state. BM25 (k1=1.2, b=0.75, top-k=10) + EXHAUSTIVE SCAN of
// slot-bearing sentences so the 24% and 41% spans are always candidates.

import type { Claim, Source } from "../../core/domain/index.js";

export interface Candidate {
  source_id: string;
  /** 0-based sentence span in the source's canonical_text */
  char_start: number;
  char_end: number;
  sentence_text: string;
  retrieval: { method: string; score: number; rank: number };
}

export interface Retriever {
  retrieve(claim: Claim): Candidate[];
}

const K1 = 1.2;
const B = 0.75;
const TOP_K = 10;

interface Sentence {
  sourceId: string;
  text: string;
  start: number;
  end: number;
  tokens: string[];
  /** slot kinds present: which slot-compatible token classes occur */
  slotKinds: Set<"number" | "percent" | "entity" | "date">;
}

function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s%]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

/**
 * Split one canonical text into sentences (deterministic, punctuation-based).
 * Honorifics ("Dr."), initials, and ordinal/decimal dots ("2.1") do not end a
 * sentence; commas are NOT terminators (they occur inside "3,400" and between
 * clauses); newlines terminate segments (headings become segments).
 * Protection replaces dots 1:1 so offsets index the ORIGINAL text.
 */
export function splitSentences(text: string): { text: string; start: number; end: number }[] {
  const protectedText = text
    .replace(/\b(?:Dr|Mr|Mrs|Ms|Prof)\./g, (m) => m.replace(".", "\u0001"))
    .replace(/\b([A-Z])\./g, (m) => m.replace(".", "\u0001"))
    .replace(/(\d)\.(\d)/g, (m) => m.replace(".", "\u0001"));
  const out: { text: string; start: number; end: number }[] = [];
  const re = /[^.!?\n]+[.!?]*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(protectedText)) !== null) {
    const seg = m[0];
    const trimmed = seg.trim();
    if (trimmed.length === 0) continue;
    const leadingWs = seg.length - seg.replace(/^\s+/, "").length;
    const start = m.index + leadingWs;
    const end = start + trimmed.length;
    out.push({ text: trimmed.replace(/\u0001/g, "."), start, end });
  }
  return out;
}

function sentenceSlots(text: string): Sentence["slotKinds"] {
  const kinds: Sentence["slotKinds"] = new Set();
  if (/\d[\d,]*(?:\.\d+)?\s?(?:%|percent)/i.test(text)) kinds.add("percent");
  else if (/\d[\d,]*(?:\.\d+)?/.test(text)) kinds.add("number");
  if (/\b(?:Dr|Mr|Mrs|Ms|Prof)\.?\s+[A-Z]/.test(text) || /\b[A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}\b/.test(text)) kinds.add("entity");
  if (/\b(?:19|20)\d{2}\b/.test(text)) kinds.add("date");
  return kinds;
}

/** Classify a claim's slots into the scan kinds it demands. */
export function claimSlotKinds(claim: Claim): Set<Sentence["slotKinds"] extends Set<infer K> ? K : never> {
  const kinds = new Set<"number" | "percent" | "entity" | "date">();
  for (const n of claim.slots.numbers) kinds.add(n.unit === "%" ? "percent" : "number");
  if (claim.slots.entities.length > 0) kinds.add("entity");
  if (claim.slots.dates.length > 0) kinds.add("date");
  return kinds;
}

export class InMemoryRetriever implements Retriever {
  private sentences: Sentence[] = [];
  private df = new Map<string, number>();

  constructor(sources: Source[]) {
    for (const src of sources) {
      for (const s of splitSentences(src.document.canonical_text)) {
        const tokens = tokenize(s.text);
        const sent: Sentence = {
          sourceId: src.source_id,
          text: s.text,
          start: s.start,
          end: s.end,
          tokens,
          slotKinds: sentenceSlots(s.text),
        };
        this.sentences.push(sent);
        for (const t of new Set(tokens)) {
          this.df.set(t, (this.df.get(t) ?? 0) + 1);
        }
      }
    }
    this.sentences.sort((a, b) =>
      a.sourceId === b.sourceId ? a.start - b.start : a.sourceId < b.sourceId ? -1 : 1,
    );
  }

  get N(): number {
    return this.sentences.length;
  }

  private bm25(claimTokens: string[]): { score: number; index: number }[] {
    const scored = this.sentences.map((sent, index) => {
      const tf = new Map<string, number>();
      for (const t of sent.tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      const dl = sent.tokens.length;
      const avgdl =
        this.sentences.reduce((acc, s) => acc + s.tokens.length, 0) / Math.max(1, this.sentences.length);
      let score = 0;
      for (const t of new Set(claimTokens)) {
        const f = tf.get(t) ?? 0;
        if (f === 0) continue;
        const n = this.df.get(t) ?? 0;
        const idf = Math.log(1 + (this.N - n + 0.5) / (n + 0.5));
        score += idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + B * (dl / avgdl))));
      }
      return { score, index };
    });
    return scored;
  }

  /**
   * Candidate generation: BM25 top-k + EXHAUSTIVE scan of every
   * slot-bearing sentence for the claim's slot kinds. Union, deduplicated.
   */
  retrieve(claim: Claim): Candidate[] {
    const claimTokens = tokenize(claim.normalized_text);
    const bm25 = this.bm25(claimTokens)
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, TOP_K);

    const wanted = claimSlotKinds(claim);
    const candidates = new Map<string, Candidate>();

    let rank = 1;
    for (const s of bm25) {
      const sent = this.sentences[s.index]!;
      candidates.set(`${sent.sourceId}:${sent.start}`, {
        source_id: sent.sourceId,
        char_start: sent.start,
        char_end: sent.end,
        sentence_text: sent.text,
        retrieval: { method: "bm25", score: s.score, rank: rank++ },
      });
    }

    // Exhaustive slot scan: every slot-bearing sentence is a candidate
    // when the claim has the matching slot kind. Rank flows after BM25 ranks.
    if (wanted.size > 0) {
      for (const sent of this.sentences) {
        const key = `${sent.sourceId}:${sent.start}`;
        if (candidates.has(key)) continue;
        let match = false;
        for (const k of wanted) if (sent.slotKinds.has(k)) match = true;
        if (match) {
          candidates.set(key, {
            source_id: sent.sourceId,
            char_start: sent.start,
            char_end: sent.end,
            sentence_text: sent.text,
            retrieval: { method: "exhaustive_scan", score: 0, rank: rank++ },
          });
        }
      }
    }

    return [...candidates.values()].sort(
      (a, b) => a.retrieval.rank - b.retrieval.rank || a.source_id.localeCompare(b.source_id),
    );
  }
}
