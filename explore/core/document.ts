// Canonical documents for single-sentence scenario text. Same fields the engine's
// text parser produces, without pulling the PDF/DOCX parsers into the browser.
// tests/explore-core.test.ts checks these against parseDocument.

import { documentId, type CanonicalDocument } from "../../core/domain/index.js";
import { canonicalize, sha256Bytes } from "../../core/provenance/canonicalize.js";

export const FIXED_TIME = "1970-01-01T00:00:00Z";

export function sentenceDocument(
  text: string,
  role: "audited" | "source",
  sourceId: string | null,
): CanonicalDocument {
  const hash = sha256Bytes(new TextEncoder().encode(text));
  return {
    document_id: documentId(hash),
    role,
    source_id: sourceId,
    display_name: `${sourceId ?? "claim"}.txt`,
    format: "txt",
    canonical_text: canonicalize(text),
    structure: [],
    locators_enabled: ["coarse", "flat"],
    content_hash: hash,
    parse_meta: { parser: "explore-sentence", parsed_at: FIXED_TIME, coarse_fallback: true, notes: [] },
  };
}
