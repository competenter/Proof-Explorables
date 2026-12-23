// Domain-level assertion failures: reducer and construction assertions are HARD
// failures — a violation is a bug, never silently coerced.

export class DomainAssertionError extends Error {
  constructor(message: string) {
    super(`[proof:domain] ${message}`);
    this.name = "DomainAssertionError";
  }
}

export function assertDomain(condition: boolean, message: string): asserts condition {
  if (!condition) throw new DomainAssertionError(message);
}
