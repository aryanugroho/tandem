import { defineConfig } from "vitest/config";

// Real processes, run locally before a merge. Never in CI.
export default defineConfig({
  test: { include: ["tests/e2e/**/*.e2e.ts"], testTimeout: 30_000, maxWorkers: 3 },
});
