import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["{apps,packages}/*/test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["{apps,packages}/*/src/**/*.ts"],
      // bin.ts files only wire a process to tested code; they run as their own processes.
      exclude: ["apps/*/src/bin.ts"],
      thresholds: { 100: true },
    },
  },
});
