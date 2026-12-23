// Frozen canonicalization + hashing.
// ONE function, ONE implementation, used everywhere: whole-document parse,
// quote capture, and render-time re-verification. No format-specific hashing.

import { createHash } from "node:crypto";

/**
 * C(s):
 *   1. NFKC-normalize (ligatures, fullwidth forms, compatibility chars)
 *   2. strip C0/C1 control chars except \n and \t
 *   3. collapse every whitespace run (space \t \n \r \f \v) to a single space
 *   4. trim leading/trailing whitespace
 */
export function canonicalize(s: string): string {
  // 1. NFKC
  let out = s.normalize("NFKC");
  // 2. strip C0/C1 control chars except \n (0x0A) and \t (0x09)
  out = Array.from(out)
    .filter((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      if (code === 0x09 || code === 0x0a) return true;
      if (code < 0x20) return false; // other C0
      if (code === 0x7f) return false; // DEL
      if (code >= 0x80 && code <= 0x9f) return false; // C1
      return true;
    })
    .join("");
  // 3. collapse whitespace runs to a single space
  out = out.replace(/[\s]+/g, " ");
  // 4. trim
  out = out.trim();
  return out;
}

export function sha256Hex(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}

/** quote_hash = "sha256:" + hex(sha256(utf8(C(quote)))) — frozen. */
export function quoteHash(quote: string): string {
  return `sha256:${sha256Hex(canonicalize(quote))}`;
}

/** source_sentence_hash / content text hashes use the same C() path. */
export function textHash(text: string): string {
  return `sha256:${sha256Hex(canonicalize(text))}`;
}

export function sha256Bytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
