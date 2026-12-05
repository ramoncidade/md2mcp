import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["packages/*/test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    server: {
      deps: {
        external: ["wrangler", "miniflare", "workerd"],
      },
    },
  },
});
