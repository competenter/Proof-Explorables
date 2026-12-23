import { defineConfig, type Plugin, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import type { RunOutput } from "./application/index.js";
import type { FixtureExpectations } from "./core/domain/index.js";

type FixtureMod = {
  runFixture: (o?: { persist?: boolean }) => Promise<{ output: RunOutput; expectations: FixtureExpectations | null }>;
  diffExpectations: (o: RunOutput, e: FixtureExpectations) => string[];
};

/**
 * Dev-only API: /api/fixture runs the REAL pipeline (executeRun over the
 * fixture files) through vite's SSR module loader and returns the structured
 * result. The UI renders exactly what the pipeline produced — nothing is
 * hardcoded in the frontend and there is no second implementation.
 */
function fixtureApiPlugin(): Plugin {
  return {
    name: "proof-fixture-api",
    configureServer(server: ViteDevServer) {
      server.middlewares.use("/api/fixture", async (_req, res) => {
        const json = (code: number, body: unknown) => {
          res.statusCode = code;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(body));
        };
        try {
          const mod = (await server.ssrLoadModule("/cli/run-fixture.ts")) as Partial<FixtureMod>;
          if (mod.runFixture === undefined) throw new Error("runFixture not found in cli/run-fixture.ts");
          const { output, expectations } = await mod.runFixture({ persist: false });
          const problems =
            mod.diffExpectations !== undefined && expectations !== null
              ? mod.diffExpectations(output, expectations)
              : null;
          json(200, { output, expectations_problems: problems });
        } catch (e) {
          json(500, { error: e instanceof Error ? e.message : String(e) });
        }
      });
    },
  };
}

/**
 * The engine hashes with `node:crypto`. Browser bundles get a small synchronous
 * stand-in; server-side loading (the fixture API above) keeps Node's module.
 */
function browserCryptoPlugin(): Plugin {
  return {
    name: "proof-browser-crypto",
    enforce: "pre",
    resolveId(source, _importer, options) {
      if (source === "node:crypto" && !options.ssr) return path("./explore/core/sha256.ts");
      return null;
    },
  };
}

/**
 * A static build has no /api/fixture, so the audit at / reads this file, which
 * the real pipeline writes during the build.
 */
function auditSnapshotPlugin(): Plugin {
  return {
    name: "proof-audit-snapshot",
    apply: "build",
    async generateBundle() {
      const { buildAuditSnapshot } = await import("./cli/audit-snapshot.js");
      this.emitFile({ type: "asset", fileName: "audit-snapshot.json", source: await buildAuditSnapshot() });
    },
  };
}

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  // Two real pages: an unknown path is a 404, not a silent copy of the audit.
  appType: "mpa",
  plugins: [browserCryptoPlugin(), react(), fixtureApiPlugin(), auditSnapshotPlugin()],
  build: {
    outDir: "dist",
    rollupOptions: {
      input: { main: path("./index.html"), explore: path("./explore/index.html") },
    },
  },
});
