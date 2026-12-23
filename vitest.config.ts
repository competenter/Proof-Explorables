import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // The fixture regression suite is heavy; run files sequentially for clean output.
    fileParallelism: false,
  },
});
