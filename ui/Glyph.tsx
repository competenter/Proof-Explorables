// Verdict glyphs: a distinct shape per verdict so colour is never the only signal.
// Drawn on a 16px grid with one stroke weight; the verdict word always accompanies them.

import type { ReactNode } from "react";
import type { Verdict } from "../core/domain/index.js";

const SHAPES: Record<Verdict, ReactNode> = {
  SUPPORTED: <path d="M3.5 8.6 6.6 11.7 12.6 4.5" />,
  PARTIALLY_SUPPORTED: (
    <>
      <circle cx="8" cy="8" r="5.25" />
      <path d="M8 2.75a5.25 5.25 0 0 1 0 10.5z" fill="currentColor" />
    </>
  ),
  CONTRADICTED: <path d="M4.2 4.2 11.8 11.8M11.8 4.2 4.2 11.8" />,
  INSUFFICIENT: (
    <>
      <path d="M5.9 6.1a2.15 2.15 0 1 1 3.4 1.75C8.5 8.45 8 8.9 8 10" />
      <circle cx="8" cy="12.4" r=".6" fill="currentColor" stroke="none" />
    </>
  ),
  UNSUPPORTED: (
    <>
      <circle cx="8" cy="8" r="5.25" />
      <path d="M4.3 11.7 11.7 4.3" />
    </>
  ),
  NOT_CHECKABLE: (
    <>
      <circle cx="8" cy="8" r="5.25" strokeDasharray="2 2.3" />
      <path d="M5.6 8h4.8" />
    </>
  ),
};

export function Glyph({ verdict, size = 16 }: { verdict: Verdict; size?: number }) {
  return (
    <svg
      className="glyph"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {SHAPES[verdict]}
    </svg>
  );
}

/** The proofer's registration mark: the target that keeps every layer aligned. */
export function RegistrationMark({ size = 26 }: { size?: number }) {
  return (
    <svg className="reg-mark" width={size} height={size} viewBox="0 0 26 26" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" focusable="false">
      <circle cx="13" cy="13" r="6.5" />
      <path d="M13 1.5v7.5M13 17v7.5M1.5 13H9M17 13h7.5" strokeLinecap="square" />
      <circle cx="13" cy="13" r="1.6" fill="currentColor" stroke="none" />
    </svg>
  );
}
