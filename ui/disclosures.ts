// Visitor-facing disclosures for the audit at /. The report it shows is a fixed, invented
// example, so these describe that example and the engine behind it.

export const FICTION_NOTICE =
  "Everything here is invented: the report, the people, the programs and the sources. Nothing describes a real organisation or person.";

export const PREPARED_NOTICE =
  "The list of claims, how claims are split into parts, and some of the judgements were prepared in advance. PROOF did not work these out by itself.";

export const LIMITS_TITLE = "What this audit cannot do";

export const AUDIT_LIMITS: { title: string; body: string }[] = [
  {
    title: "Negation",
    body: "It can miss a plain “did not”, so a passage that denies a claim may not count against it.",
  },
  {
    title: "Numbers",
    body: "Its number check is crude. A figure about something else can count against a claim, and figures written differently can slip past.",
  },
  {
    title: "Citations",
    body: "It ignores them. A claim is compared with all the sources, not only the one it names. “The cited source” in an explanation means the source of the passage shown.",
  },
  {
    title: "Judgements written by hand",
    body: "It does not work out support from meaning. In this audit, a person judged each passage marked as supporting a claim, fully or partly.",
  },
  {
    title: "Who said or did what",
    body: "It does not reliably track speakers, quotations or which program a sentence is about.",
  },
];

/** Verdicts known to be misleading, shown beside the verdict. The verdict itself is unchanged. */
export const CLAIM_WARNINGS: Record<string, string> = {
  cl_0006:
    "Treat this verdict with caution. “Contradicted” comes only from two names differing: the claim names Dr. Elena Vasquez and the passage names Dr. Marcus Webb. The passage is about a different program, so it does not show that the claim is false. PROOF does not reliably check who said what about which program.",
};
