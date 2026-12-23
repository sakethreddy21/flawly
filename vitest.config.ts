import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["{apps,packages}/*/test/**/*.test.{ts,tsx}"], testTimeout: 90_000, hookTimeout: 30_000 },
});
