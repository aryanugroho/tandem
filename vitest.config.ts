import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "node",
          setupFiles: ["packages/providers/test/no-real-keychain.ts"],
          include: ["{apps,packages}/*/test/**/*.test.ts"],
          exclude: [...configDefaults.exclude, "apps/desktop/**"],
        },
      },
      { test: { name: "desktop", environment: "happy-dom", include: ["apps/desktop/test/**/*.test.{ts,tsx}"], setupFiles: ["packages/providers/test/no-real-keychain.ts"] } },
    ],
    coverage: {
      provider: "v8",
      include: ["{apps,packages}/*/src/**/*.{ts,tsx}"],
      // These files only wire a process or a window to tested code.
      exclude: ["apps/*/src/bin.ts", "apps/desktop/src/main.tsx"],
      thresholds: { 100: true },
    },
  },
});
