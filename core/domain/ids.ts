// Deterministic ID assignment. Stable given identical inputs.

export function claimId(order: number): string {
  return `cl_${String(order).padStart(4, "0")}`;
}

export function evidenceId(order: number): string {
  return `ev_${String(order).padStart(4, "0")}`;
}

export function relationshipId(order: number): string {
  return `rel_${String(order).padStart(4, "0")}`;
}

export function explanationId(order: number): string {
  return `exp_${String(order).padStart(4, "0")}`;
}

export function documentId(contentHashHex: string): string {
  return `doc_${contentHashHex.slice(0, 16)}`;
}

export function runId(docHash16: string, iso: string): string {
  // Second granularity (minute granularity collided for back-to-back runs).
  return `runs/${docHash16}-${iso.replaceAll(":", "-").slice(0, 19)}`;
}
