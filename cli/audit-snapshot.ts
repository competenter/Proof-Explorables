// The static build's copy of the audit: the same response /api/fixture gives in
// development, computed once at build time. The build fails rather than publish
// results that no longer match the frozen expectations.

import { diffExpectations, runFixture } from "./run-fixture.js";

export async function buildAuditSnapshot(run: typeof runFixture = runFixture): Promise<string> {
  const { output, expectations } = await run({ persist: false });
  if (expectations === null) throw new Error("audit snapshot: fixture expectations are missing");
  const problems = diffExpectations(output, expectations);
  if (problems.length > 0) {
    throw new Error(`audit snapshot: results do not match the fixture expectations: ${problems.join("; ")}`);
  }
  return JSON.stringify({ output, expectations_problems: problems });
}
