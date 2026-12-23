// The static build's results must be the live audit's results.
import { describe, expect, it } from "vitest";
import { buildAuditSnapshot } from "../cli/audit-snapshot.js";
import { runFixture } from "../cli/run-fixture.js";
import { describeSnapshotFailure } from "../ui/present.js";

/** Timestamps and the run id differ between two runs; nothing else may. */
const stable = (value: unknown) =>
  JSON.stringify(value).replace(/\d{4}-\d{2}-\d{2}T\d{2}[:-]\d{2}[:-]\d{2}(\.\d+)?Z?/g, "TIME");

describe("audit snapshot", () => {
  it("equals what the live pipeline returns", async () => {
    const snapshot = JSON.parse(await buildAuditSnapshot());
    const { output } = await runFixture({ persist: false });
    expect(stable(snapshot.output)).toBe(stable(output));
    expect(snapshot.expectations_problems).toEqual([]);
  });

  it("contains no local file paths", async () => {
    expect(await buildAuditSnapshot()).not.toContain(process.cwd());
  });

  it("refuses to build when results differ from the frozen expectations", async () => {
    const regressed: typeof runFixture = async (options) => {
      const run = await runFixture(options);
      return { ...run, output: { ...run.output, counts: { ...run.output.counts, supported: 9 } } };
    };
    await expect(buildAuditSnapshot(regressed)).rejects.toThrow("do not match the fixture expectations");
  });

  it("refuses to build without expectations", async () => {
    const bare: typeof runFixture = async (options) => ({ ...(await runFixture(options)), expectations: null });
    await expect(buildAuditSnapshot(bare)).rejects.toThrow("expectations are missing");
  });

  it("describes a load failure without mentioning a server", () => {
    expect(describeSnapshotFailure().message).not.toMatch(/server|service|run/i);
  });
});
