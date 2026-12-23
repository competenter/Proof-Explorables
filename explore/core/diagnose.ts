// Triage for a failing scenario test: is the scenario wrong, or the engine?

export type Diagnosis = "OK" | "INVALID_FIXTURE" | "UNRESOLVED" | "ENGINE_REGRESSION";

export function diagnose(input: {
  validationError: boolean;
  mismatch: boolean;
  /** Result of the minimal control pair; undefined when none has been run. */
  controlPasses?: boolean;
}): Diagnosis {
  if (input.validationError) return "INVALID_FIXTURE";
  if (!input.mismatch) return "OK";
  return input.controlPasses === false ? "ENGINE_REGRESSION" : "UNRESOLVED";
}
