import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["{apps,packages}/*/test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["{apps,packages}/*/src/**/*.ts"],
      // bin.ts only wires start() to stdout; it runs as its own process.
      exclude: ["apps/daemon/src/bin.ts"],
      thresholds: { 100: true },
    },
  },
});
