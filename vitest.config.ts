import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Most tests work on one runner's data without signing in; see server/__tests__/setup.ts.
    setupFiles: ["server/__tests__/setup.ts"],
  },
});
