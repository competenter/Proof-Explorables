// Parser tests — as exercised in every format becomes exactly
// one CanonicalDocument, canonical_text is produced by the frozen C() pipeline,
// and malformed input fails HONESTLY with typed ParseFailure codes.
//
// DOCX and PDF binaries are constructed in-test (no external fixture files):
//  - DOCX: minimal OOXML zip (stored entries), shared with tests/helpers/docx-builder.ts
//  - PDF : minimal hand-built PDF (Tj text ops + byte-accurate xref)

import { describe, it, expect } from "vitest";
import { parseDocument, ParseFailure, detectFormat } from "../adapters/documents/parse.js";
import { canonicalize } from "../core/provenance/canonicalize.js";
import { makeDocx } from "./helpers/docx-builder.js";
import type { StructureNode } from "../core/domain/index.js";

const bytes = (s: string) => new TextEncoder().encode(s);

// ---- minimal PDF builder (one Tj per line; byte-accurate xref) ----
function escapePdfText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function buildPdf(pages: string[][]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: string[] = [];
  let pos = 0;
  const offsets: number[] = [];
  const push = (s: string) => {
    chunks.push(s);
    pos += enc.encode(s).length;
  };
  const addObj = (body: string) => {
    offsets.push(pos);
    push(`${offsets.length} 0 obj\n${body}\nendobj\n`);
  };
  push("%PDF-1.4\n");
  addObj(`<< /Type /Catalog /Pages 2 0 R >>`);
  const kids = pages.map((_, i) => `${3 + 2 * i} 0 R`).join(" ");
  addObj(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  const fontNum = 3 + 2 * pages.length;
  pages.forEach((lines, i) => {
    const contentNum = 4 + 2 * i;
    addObj(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentNum} 0 R /Resources << /Font << /F1 ${fontNum} 0 R >> >> >>`,
    );
    const stream =
      `BT /F1 12 Tf 72 720 Td ` +
      lines.map((l, j) => `${j > 0 ? "0 -16 Td " : ""}(${escapePdfText(l)}) Tj `).join("") +
      `ET`;
    addObj(`<< /Length ${enc.encode(stream).length} >>\nstream\n${stream}\nendstream`);
  });
  addObj(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`);
  const xrefPos = pos;
  let xref = `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) xref += `${String(off).padStart(10, "0")} 00000 n \n`;
  xref += `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  push(xref);
  return enc.encode(chunks.join(""));
}

async function expectParseFailure(file: { fileName: string; bytes: Uint8Array }, reason: string) {
  try {
    await parseDocument(file, { role: "source", source_id: "src_X" });
    expect.unreachable(`expected ParseFailure(${reason})`);
  } catch (e) {
    expect(e).toBeInstanceOf(ParseFailure);
    expect((e as ParseFailure).reason).toBe(reason);
  }
}

describe("format detection", () => {
  it("maps extensions to the closed SourceFormat set", () => {
    expect(detectFormat("a.md")).toBe("markdown");
    expect(detectFormat("a.markdown")).toBe("markdown");
    expect(detectFormat("a.txt")).toBe("txt");
    expect(detectFormat("a.docx")).toBe("docx");
    expect(detectFormat("a.pdf")).toBe("pdf");
    expect(() => detectFormat("a.html")).toThrow(ParseFailure);
  });
});

describe("markdown", () => {
  it("produces canonical_text via C(), strips markers, keeps heading titles", async () => {
    const doc = await parseDocument(
      { fileName: "r.md", bytes: bytes("# Findings\n\nThe program reduced visits by 42%.\n\n[Source A] Data were audited.\n") },
      { role: "audited" },
    );
    expect(doc.format).toBe("markdown");
    expect(doc.canonical_text).toBe(canonicalize("Findings") + "\n" + canonicalize("The program reduced visits by 42%.") + "\n" + canonicalize("Data were audited."));
    expect(doc.canonical_text).not.toContain("#");
    expect(doc.canonical_text).not.toContain("[Source A]");
    expect(doc.structure).toHaveLength(1);
    expect(doc.structure[0]?.title).toBe("Findings");
    expect(doc.structure[0]?.ordinal).toBe("1");
    expect(doc.locators_enabled).toContain("flat");
  });

  it("computes hierarchical ordinals and extends section ranges to EOF", async () => {
    const doc = await parseDocument(
      {
        fileName: "r.md",
        bytes: bytes("# Overview\nintro\n## Results\nbody text here\n## Costs\nmore text\n"),
      },
      { role: "audited" },
    );
    const top = doc.structure.map((n) => `${n.ordinal}:${n.title}`);
    expect(top).toEqual(["1:Overview"]);
    expect(doc.structure[0]?.children.map((c) => `${c.ordinal}:${c.title}`)).toEqual([
      "1.1:Results",
      "1.2:Costs",
    ]);
    const flat: StructureNode[] = [];
    const collect = (n: StructureNode) => {
      flat.push(n);
      n.children.forEach(collect);
    };
    doc.structure.forEach(collect);
    for (const n of flat) {
      expect(n.char_end).toBeGreaterThan(n.char_start);
      expect(n.char_end).toBeLessThanOrEqual(doc.canonical_text.length);
    }
  });

  it("rejects empty files with reason 'empty'", async () => {
    await expectParseFailure({ fileName: "r.md", bytes: bytes("   \n  \t ") }, "empty");
  });

  it("rejects unsupported formats before reading content", async () => {
    await expectParseFailure({ fileName: "r.doc", bytes: bytes("hello") }, "unsupported_format");
  });
});

describe("txt", () => {
  it("canonicalizes the whole text with no structure", async () => {
    const doc = await parseDocument(
      { fileName: "a.txt", bytes: bytes("Sentence   one.\n\nSentence\ttwo.") },
      { role: "source", source_id: "src_T" },
    );
    expect(doc.format).toBe("txt");
    expect(doc.structure).toEqual([]);
    expect(doc.locators_enabled).toContain("coarse");
    for (const line of doc.canonical_text.split("\n")) {
      expect(line).toBe(canonicalize(line)); // idempotent under C()
    }
    expect(doc.canonical_text).toContain("Sentence one.");
    expect(doc.canonical_text).toContain("Sentence two.");
  });
});

describe("docx", () => {
  it("extracts paragraphs and headings from a real OOXML package", async () => {
    const docxBytes = makeDocx([
      { tag: "h1", text: "Audit Report" },
      { tag: "p", text: "The clinic program served 3,400 patients." },
      { tag: "p", text: "Satisfaction was 87% among respondents." },
    ]);
    const doc = await parseDocument({ fileName: "a.docx", bytes: docxBytes }, { role: "source", source_id: "src_X" });
    expect(doc.format).toBe("docx");
    expect(doc.canonical_text).toContain("Audit Report");
    expect(doc.canonical_text).toContain("The clinic program served 3,400 patients.");
    expect(doc.canonical_text).toContain("87% among respondents");
    expect(doc.structure.some((n) => n.title === "Audit Report")).toBe(true);
  });

  it("decodes XML entities", async () => {
    const docxBytes = makeDocx([{ tag: "p", text: "Tom & Jerry said \"hi\" &lt;tag&gt;" }]);
    const doc = await parseDocument({ fileName: "a.docx", bytes: docxBytes }, { role: "source", source_id: "src_X" });
    expect(doc.canonical_text).toContain('Tom & Jerry said "hi" <tag>');
  });

  it("fails honestly on a corrupt zip (reason: unreadable)", async () => {
    await expectParseFailure({ fileName: "a.docx", bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]) }, "unreadable");
  });

  it("fails honestly on an empty package (reason: empty)", async () => {
    await expectParseFailure({ fileName: "a.docx", bytes: makeDocx([]) }, "empty");
  });
});

describe("pdf", () => {
  it("extracts text with paged structure", async () => {
    const pdfBytes = buildPdf([["Page one sentence.", "Second line here."], ["Page two sentence."]]);
    const doc = await parseDocument({ fileName: "a.pdf", bytes: pdfBytes }, { role: "source", source_id: "src_P" });
    expect(doc.format).toBe("pdf");
    expect(doc.canonical_text).toContain("Page one sentence.");
    expect(doc.canonical_text).toContain("Page two sentence.");
    expect(doc.locators_enabled).toContain("paged");
    expect(doc.structure.map((n) => n.ordinal)).toEqual(["p.1", "p.2"]);
  });

  it("fails honestly on garbage bytes (reason: no_text_layer or unreadable)", async () => {
    try {
      await parseDocument({ fileName: "a.pdf", bytes: bytes("this is not a pdf at all") }, { role: "source", source_id: "src_P" });
      expect.unreachable("expected ParseFailure");
    } catch (e) {
      expect(e).toBeInstanceOf(ParseFailure);
      expect(["no_text_layer", "unreadable"]).toContain((e as ParseFailure).reason);
    }
  });
});

describe("parse invariants (all formats)", () => {
  it("canonical_text is line-wise C(): every line equals canonicalize(line)", async () => {
    const doc = await parseDocument(
      { fileName: "r.md", bytes: bytes("# T\n\nAlpha beta  gamma.\n") },
      { role: "audited" },
    );
    const lines = doc.canonical_text.split("\n");
    // Empty raw lines are dropped; surviving lines are exactly C() of themselves.
    expect(lines).toEqual(["T", "Alpha beta gamma."]);
    for (const line of lines) expect(line).toBe(canonicalize(line));
  });

  it("document_id and content_hash derive from sha256 of raw bytes", async () => {
    const file = { fileName: "r.md", bytes: bytes("# Determinism\n") };
    const a = await parseDocument(file, { role: "audited" });
    const b = await parseDocument(file, { role: "audited" });
    expect(a.document_id).toBe(b.document_id);
    expect(a.content_hash).toBe(b.content_hash);
    expect(a.document_id).toMatch(/^doc_[0-9a-f]{16}$/);
    expect(a.content_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("audited vs source role and source_id are preserved", async () => {
    const doc = await parseDocument({ fileName: "r.md", bytes: bytes("x") }, { role: "source", source_id: "src_A", display_name: "Source A" });
    expect(doc.role).toBe("source");
    expect(doc.source_id).toBe("src_A");
    expect(doc.display_name).toBe("Source A");
  });
});

// Regression: structure offsets once drifted by the number of preceding line breaks
// (the "\n" joiner had no entry in the raw→canonical map), so section ranges ended
// short of their real boundaries and spans near a section's end lost their section.
describe("structure offsets are true indices into canonical_text", () => {
  const flatten = (nodes: StructureNode[]): StructureNode[] => nodes.flatMap((n) => [n, ...flatten(n.children)]);
  const md = "# Report\n\nIntro line.\n\n## Results\nFirst finding.\nSecond finding.\n\n\n### Detail\nTail sentence.\n\n## Notes\nClosing note.\n";

  it("every heading node starts exactly at its own title line", async () => {
    const doc = await parseDocument({ fileName: "r.md", bytes: bytes(md) }, { role: "audited" });
    for (const n of flatten(doc.structure)) {
      expect(doc.canonical_text.slice(n.char_start, n.char_start + n.title.length)).toBe(n.title);
    }
  });

  it("section ranges tile the document: each ends where the next heading starts; the last ends at EOF", async () => {
    const doc = await parseDocument({ fileName: "r.md", bytes: bytes(md) }, { role: "audited" });
    const ordered = flatten(doc.structure).sort((a, b) => a.char_start - b.char_start);
    for (let i = 0; i < ordered.length - 1; i++) expect(ordered[i]!.char_end).toBe(ordered[i + 1]!.char_start);
    expect(ordered.at(-1)!.char_end).toBe(doc.canonical_text.length);
  });

  it("a sentence at the very end of a section is located inside that section", async () => {
    const doc = await parseDocument({ fileName: "r.md", bytes: bytes(md) }, { role: "audited" });
    const start = doc.canonical_text.indexOf("Tail sentence.");
    const detail = flatten(doc.structure).find((n) => n.title === "Detail")!;
    expect(start).toBeGreaterThanOrEqual(detail.char_start);
    expect(start + "Tail sentence.".length).toBeLessThanOrEqual(detail.char_end);
  });
});
