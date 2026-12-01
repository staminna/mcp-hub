import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    setupFiles: ["tests/setup.ts"],
    testTimeout: 15000,
    // Two sets of tests, each inheriting everything above: the hub's run in Node, the
    // dashboard's in a browser-like page (jsdom)
    projects: [
      { extends: true, test: { name: "hub", include: ["tests/**/*.test.ts"], environment: "node" } },
      { extends: true, test: { name: "web", include: ["web/src/**/*.test.{ts,tsx}"], environment: "jsdom" } },
    ],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts", "web/src/**/*.{ts,tsx}"],
      // types.ts holds only types (no runtime code); tests aren't measured
      exclude: ["src/types.ts", "**/*.test.{ts,tsx}", "web/src/test/**"],
      reporter: ["text", "html"],
      thresholds: { lines: 95, statements: 95, functions: 95, branches: 95 },
    },
  },
});
